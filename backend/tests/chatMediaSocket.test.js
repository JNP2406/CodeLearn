const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { io } = require("socket.io-client");

const BASE_URL = "http://localhost:3001";
const MENTORING_ID = 2;

const studentToken = process.env.STUDENT_TOKEN;
const mentorToken = process.env.MENTOR_TOKEN;
const demoToken = process.env.DEMO_TOKEN;

const testDir = path.join(
  process.env.TEMP,
  "codelearn-media-test",
);

const sockets = [];

let passed = 0;

function pass(message) {
  passed++;
  console.log(`PASS: ${message}`);
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, {
      auth: { token },
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      timeout: 5000,
      autoConnect: false,
    });

    sockets.push(socket);

    socket.once("connect", () => {
      resolve(socket);
    });

    socket.once("connect_error", reject);

    socket.connect();
  });
}

function joinRoom(socket, mentoringId) {
  return new Promise((resolve, reject) => {
    socket.timeout(5000).emit(
      "join_mentoring",
      { mentoring_id: mentoringId },
      (error, response) => {
        if (error) {
          return reject(error);
        }

        resolve(response);
      },
    );
  });
}

async function uploadMedia(
  token,
  filename,
  mimeType,
) {
  const filePath = path.join(testDir, filename);

  const buffer = fs.readFileSync(filePath);

  const form = new FormData();

  form.append(
    "media",
    new Blob([buffer], { type: mimeType }),
    filename,
  );

  const response = await fetch(
    `${BASE_URL}/api/messages/${MENTORING_ID}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    },
  );

  const body = await response.json();

  assert.equal(
    response.status,
    201,
    JSON.stringify(body),
  );

  return body.data;
}

function waitForMedia(socket, type, senderId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("new_message", listener);

      reject(
        new Error(`Timed out waiting for ${type}`),
      );
    }, 10000);

    function listener(message) {
      if (
        message.mentoring_id === MENTORING_ID &&
        message.message_type === type &&
        message.sender_id === senderId
      ) {
        clearTimeout(timeout);

        socket.off("new_message", listener);

        resolve(message);
      }
    }

    socket.on("new_message", listener);
  });
}

async function run() {
  assert.ok(studentToken, "Student token required");
  assert.ok(mentorToken, "Mentor token required");
  assert.ok(demoToken, "Demo token required");

  const student = await connectSocket(studentToken);
  pass("Student Socket.IO authenticated");

  const mentor = await connectSocket(mentorToken);
  pass("Mentor Socket.IO authenticated");

  const demo = await connectSocket(demoToken);
  pass("Student Demo Socket.IO authenticated");

  const studentJoin = await joinRoom(
    student,
    MENTORING_ID,
  );

  assert.equal(studentJoin.success, true);
  pass("Student joined mentoring room 2");

  const mentorJoin = await joinRoom(
    mentor,
    MENTORING_ID,
  );

  assert.equal(mentorJoin.success, true);
  pass("Mentor joined mentoring room 2");

  const unauthorizedJoin = await joinRoom(
    demo,
    MENTORING_ID,
  );

  assert.equal(unauthorizedJoin.success, false);
  pass("Unauthorized room access rejected");

  const demoJoin = await joinRoom(demo, 1);

  assert.equal(demoJoin.success, true);
  pass("Student Demo joined own mentoring room");

  const unauthorizedMessages = [];

  demo.on("new_message", (message) => {
    unauthorizedMessages.push(message);
  });

  const [savedImage, receivedImage] =
    await Promise.all([
      uploadMedia(
        studentToken,
        "test.jpg",
        "image/jpeg",
      ),
      waitForMedia(mentor, "image", 3),
    ]);

  pass("Image upload returned HTTP 201");

  assert.equal(receivedImage.id, savedImage.id);
  assert.equal(receivedImage.media_url, savedImage.media_url);
  assert.equal(receivedImage.message_text, null);

  pass("Mentor received image message in real-time");

  const [savedVideo, receivedVideo] =
    await Promise.all([
      uploadMedia(
        mentorToken,
        "test.mp4",
        "video/mp4",
      ),
      waitForMedia(student, "video", 2),
    ]);

  pass("Video upload returned HTTP 201");

  assert.equal(receivedVideo.id, savedVideo.id);
  assert.equal(receivedVideo.media_url, savedVideo.media_url);
  assert.equal(receivedVideo.message_text, null);

  pass("Student received video message in real-time");

  await new Promise((resolve) => {
    setTimeout(resolve, 1000);
  });

  assert.equal(
    unauthorizedMessages.filter(
      (message) =>
        message.mentoring_id === MENTORING_ID,
    ).length,
    0,
  );

  pass("Private room isolation verified");

  console.log(`\nRESULT: ${passed}/12 PASS`);
}

run()
  .catch((error) => {
    console.error("\nFAIL:", error.message);
    console.log(`RESULT: ${passed}/12 PASS`);

    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((socket) => {
      socket.disconnect();
    });
  });