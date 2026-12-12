const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { io } = require("socket.io-client");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const BASE = "http://localhost:3001";

const student = process.env.TEST_STUDENT_3_TOKEN;
const mentor = process.env.MENTOR_TOKEN;
const outsider = process.env.DEMO_TOKEN;

const marker = "Regression-" + randomUUID();
const testLink = "https://example.com/" + marker;

const sockets = [];

let requestId = null;
let mentoringId = null;
let passed = 0;

function pass(message) {
    passed++;
    console.log("[PASS] " + message);
}

async function query(sql, params = []) {
    const [rows] = await db.query(sql, params);
    return rows;
}

async function api(endpoint, token, expected, method = "GET", body) {
    const response = await fetch(BASE + endpoint, {
        method,
        headers: {
            ...(token ? {
                Authorization: "Bearer " + token
            } : {}),
            "Content-Type": "application/json"
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000)
    });

    const data = await response.json();

    assert.equal(
        response.status,
        expected,
        endpoint + ": " + JSON.stringify(data)
    );

    return data;
}

async function snapshot() {
    const result = {};

    for (const table of [
        "mentoring_requests",
        "mentorings",
        "messages",
        "notifications",
        "session_progress",
        "case_study_reviews",
        "student_certificates"
    ]) {
        result[table] = await query(
            "SELECT * FROM ?? ORDER BY id",
            [table]
        );
    }

    return result;
}

function connect(token) {
    return new Promise((resolve, reject) => {
        const socket = io(BASE, {
            auth: token ? { token } : {},
            transports: ["websocket"],
            forceNew: true,
            reconnection: false,
            timeout: 5000,
            autoConnect: false
        });

        sockets.push(socket);

        socket.once("connect", () => resolve(socket));
        socket.once("connect_error", reject);

        socket.connect();
    });
}

function join(socket, id, continuous = false) {
    return socket.timeout(5000).emitWithAck(
        "join_mentoring",
        {
            mentoring_id: id,
            continuous
        }
    );
}

function capture(socket) {
    const events = [];

    socket.on("new_message", message => {
        events.push(message);
    });

    return events;
}

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

async function verifyDelivery(id, expected, excluded) {
    const deadline = Date.now() + 5000;

    while (
        Date.now() < deadline &&
        !expected.every(events =>
            events.some(message => message.id === id)
        )
    ) {
        await sleep(50);
    }

    await sleep(500);

    for (const events of expected) {
        assert.equal(
            events.filter(message => message.id === id).length,
            1,
            "Missing or duplicate socket event"
        );
    }

    for (const events of excluded) {
        assert.equal(
            events.filter(message => message.id === id).length,
            0,
            "Message leaked to excluded socket"
        );
    }
}

async function mediaRequest(id, token, expected) {
    const response = await fetch(
        BASE + "/api/messages/media/" + id,
        {
            headers: token ? {
                Authorization: "Bearer " + token
            } : {},
            signal: AbortSignal.timeout(30000)
        }
    );

    const bytes = Buffer.from(
        await response.arrayBuffer()
    );

    assert.equal(response.status, expected);

    if (expected === 200) {
        assert.ok(bytes.length > 0);

        assert.match(
            response.headers.get("cache-control") || "",
            /no-store/i
        );
    }

    return bytes;
}

async function uploadInvalid(id, token, expected) {
    const form = new FormData();

    form.append(
        "media",
        new Blob(
            [Buffer.alloc(32, 65)],
            { type: "image/jpeg" }
        ),
        "invalid.jpg"
    );

    const response = await fetch(
        BASE + `/api/messages/${id}/media`,
        {
            method: "POST",
            headers: {
                Authorization: "Bearer " + token
            },
            body: form,
            signal: AbortSignal.timeout(30000)
        }
    );

    await response.arrayBuffer();

    assert.equal(response.status, expected);
}

function mediaFiles() {
    return ["images", "videos"].flatMap(directory =>
        fs.readdirSync(
            path.join("private_uploads", "chat", directory)
        ).map(name => directory + "/" + name)
    ).sort();
}

async function cleanup() {
    if (!requestId) return;

    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [requests] = await connection.query(`
            SELECT *
            FROM mentoring_requests
            WHERE id = ?
            FOR UPDATE
        `, [requestId]);

        assert.equal(requests.length, 1);
        assert.equal(requests[0].student_id, 5);
        assert.equal(requests[0].mentor_id, 2);
        assert.equal(requests[0].course_id, 1);

        const [periods] = await connection.query(`
            SELECT id
            FROM mentorings
            WHERE request_id = ?
            FOR UPDATE
        `, [requestId]);

        for (const period of periods) {
            const [messages] = await connection.query(`
                SELECT *
                FROM messages
                WHERE mentoring_id = ?
                FOR UPDATE
            `, [period.id]);

            assert.ok(messages.every(message =>
                message.media_url == null &&
                [marker, testLink].includes(
                    message.message_text
                )
            ), "Unexpected message in test fixture");

            const [reviews] = await connection.query(`
                SELECT id
                FROM case_study_reviews
                WHERE mentoring_id = ?
            `, [period.id]);

            assert.equal(reviews.length, 0);

            await connection.query(`
                DELETE FROM messages
                WHERE mentoring_id = ?
            `, [period.id]);
        }

        await connection.query(`
            DELETE FROM notifications
            WHERE
                (user_id = 2 AND event_key = ?)
                OR
                (user_id = 5 AND event_key IN (?, ?))
        `, [
            "mentoring_request:" + requestId,
            "request_accepted:" + requestId,
            "request_declined:" + requestId
        ]);

        await connection.query(`
            DELETE FROM mentorings
            WHERE request_id = ?
        `, [requestId]);

        await connection.query(`
            DELETE FROM mentoring_requests
            WHERE id = ?
        `, [requestId]);

        await connection.commit();

        console.log("[CLEANUP] Test request", requestId);

        requestId = null;

    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function run() {
    let before;
    let filesBefore;

    try {
        assert.ok(student && mentor && outsider);

        // Preflight: preserve existing data.

        const conflicts = await query(`
            SELECT id FROM mentorings
            WHERE student_id = 5
              AND status = 'active'
              AND (mentor_id = 2 OR course_id = 1)
        `);

        assert.equal(conflicts.length, 0);

        const pending = await query(`
            SELECT id FROM mentoring_requests
            WHERE student_id = 5
              AND mentor_id = 2
              AND status = 'pending'
        `);

        assert.equal(pending.length, 0);

        const oldPeriods = await query(`
            SELECT id
            FROM mentorings
            WHERE student_id = 5
              AND mentor_id = 2
              AND course_id = 2
              AND status = 'completed'
            ORDER BY id DESC
        `);

        assert.ok(oldPeriods.length > 0);

        const oldId = oldPeriods[0].id;

        const existingMedia = await query(`
            SELECT msg.id, msg.message_type, msg.media_url
            FROM messages msg
            JOIN mentorings m
              ON m.id = msg.mentoring_id
            WHERE m.student_id = 5
              AND m.mentor_id = 2
              AND msg.message_type IN ('image', 'video')
            ORDER BY msg.id DESC
        `);

        const image = existingMedia.find(
            row => row.message_type === "image"
        );

        const video = existingMedia.find(
            row => row.message_type === "video"
        );

        assert.ok(image && video,
            "Existing image and video required");

        before = await snapshot();
        filesBefore = mediaFiles();

        const created = await api(
            "/api/mentorings/student/requests",
            student,
            201,
            "POST",
            {
                mentor_id: 2,
                course_id: 1,
                from_session: 5,
                to_session: 5,
                include_final_project: true
            }
        );

        requestId = created.request_id;

        const accepted = await api(
            `/api/mentorings/requests/${requestId}/respond`,
            mentor,
            200,
            "PATCH",
            { action: "accept" }
        );

        mentoringId = accepted.mentoring_id;

        console.log("[SETUP] Temporary mentoring", mentoringId);

        // TEST 1: Authentication.

        await assert.rejects(connect(null));
        await assert.rejects(connect("invalid-test-token"));

        pass("Missing and invalid Socket.IO tokens rejected");

        const studentSocket = await connect(student);
        const mentorSocket = await connect(mentor);
        const legacySocket = await connect(mentor);
        const outsiderSocket = await connect(outsider);

        // TEST 2: Unauthorized rooms.

        assert.equal(
            (await join(outsiderSocket, oldId, true)).success,
            false
        );

        assert.equal(
            (await join(outsiderSocket, mentoringId)).success,
            false
        );

        assert.equal(
            (await join(studentSocket, -1, true)).success,
            false
        );

        pass("Unauthorized and invalid room joins rejected");

        // TEST 3: Continuous and legacy rooms.

        assert.equal(
            (await join(studentSocket, oldId, true)).success,
            true
        );

        assert.equal(
            (await join(mentorSocket, mentoringId, true)).success,
            true
        );

        assert.equal(
            (await join(mentorSocket, mentoringId)).success,
            true
        );

        assert.equal(
            (await join(legacySocket, mentoringId)).success,
            true
        );

        pass("Continuous and legacy rooms remain compatible");

        // TEST 4: Current period and old-period protection.

        const oldHistory = await api(
            "/api/messages/" + oldId,
            student,
            200
        );

        assert.equal(oldHistory.can_chat, false);

        assert.equal(
            oldHistory.current_period.id,
            mentoringId
        );

        assert.equal(
            Number(oldHistory.current_period.can_chat),
            1
        );

        await api(
            "/api/messages/" + oldId,
            student,
            403,
            "POST",
            {
                message_type: "text",
                message_text: marker
            }
        );

        pass("Current mentoring synchronized and ended ID remains read-only");

        const studentEvents = capture(studentSocket);
        const mentorEvents = capture(mentorSocket);
        const legacyEvents = capture(legacySocket);
        const outsiderEvents = capture(outsiderSocket);

        // TEST 5: Real-time text across mentoring periods.

        const sent = await api(
            "/api/messages/" + mentoringId,
            student,
            201,
            "POST",
            {
                message_type: "text",
                message_text: marker
            }
        );

        await verifyDelivery(
            sent.data.id,
            [studentEvents, mentorEvents, legacyEvents],
            [outsiderEvents]
        );

        pass("Cross-period text delivered exactly once without leakage");

        // TEST 6: Legacy leave and link delivery.

        const leave = await legacySocket
            .timeout(5000)
            .emitWithAck("leave_mentoring", {
                mentoring_id: mentoringId
            });

        assert.equal(leave.success, true);

        const link = await api(
            "/api/messages/" + mentoringId,
            mentor,
            201,
            "POST",
            {
                message_type: "link",
                message_text: testLink
            }
        );

        await verifyDelivery(
            link.data.id,
            [studentEvents, mentorEvents],
            [legacyEvents, outsiderEvents]
        );

        pass("Link delivery and legacy room leave work correctly");

        // TEST 7: History and dashboard consistency.

        const history = await api(
            "/api/messages/" + oldId,
            student,
            200
        );

        for (const id of [
            sent.data.id,
            link.data.id,
            image.id,
            video.id
        ]) {
            assert.equal(
                history.messages.filter(
                    message => message.id === id
                ).length,
                1
            );
        }

        const studentDashboard = await api(
            "/api/mentorings/student/dashboard",
            student,
            200
        );

        const mentorDashboard = await api(
            "/api/mentorings/mentor/dashboard",
            mentor,
            200
        );

        const matching = [
            ...studentDashboard.mentorings.filter(
                row => row.mentor_id === 2
            ),
            ...mentorDashboard.active_mentorings.filter(
                row => row.student_id === 5
            )
        ];

        assert.ok(matching.length >= 2);

        for (const row of matching) {
            assert.equal(row.last_message, testLink);
            assert.equal(row.last_message_type, "link");
        }

        pass("Mixed history and latest dashboard preview preserved");

        // TEST 8: Private image and video access.

        for (const media of [image, video]) {
            await mediaRequest(media.id, null, 401);
            await mediaRequest(media.id, outsider, 404);

            const a = await mediaRequest(
                media.id, student, 200
            );

            const b = await mediaRequest(
                media.id, mentor, 200
            );

            assert.ok(a.equals(b));

            const publicResponse = await fetch(
                BASE + "/uploads/" + media.media_url
            );

            await publicResponse.arrayBuffer();

            assert.equal(publicResponse.status, 404);
        }

        pass("Historical image and video remain private and accessible");

        // TEST 9: Invalid uploads.

        const messagesBefore = await query(
            "SELECT * FROM messages ORDER BY id"
        );

        await uploadInvalid(mentoringId, student, 415);
        await uploadInvalid(mentoringId, outsider, 404);
        await uploadInvalid(oldId, student, 403);

        assert.deepEqual(
            await query("SELECT * FROM messages ORDER BY id"),
            messagesBefore
        );

        assert.deepEqual(mediaFiles(), filesBefore);

        pass("Invalid uploads leave no files or messages");

    } finally {
        sockets.forEach(socket => socket.disconnect());

        try {
            await cleanup();

            if (before) {
                assert.deepEqual(await snapshot(), before);

                assert.deepEqual(mediaFiles(), filesBefore);

                pass("Original database and media records preserved");
            }

        } finally {
            await db.end();
        }
    }

    assert.equal(passed, 10);

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/10 TESTS PASSED`);
    console.log("==============================");
}

run().catch(error => {
    console.error("[FAIL]", error.message);
    console.error("[FIXTURE]", { requestId, mentoringId });
    process.exitCode = 1;
});
