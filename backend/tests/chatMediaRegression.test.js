const assert = require("node:assert/strict");
const { io } = require("socket.io-client");

const BASE_URL = "http://localhost:3001";

const studentToken = process.env.STUDENT_TOKEN;
const mentorToken = process.env.MENTOR_TOKEN;

const imageId = Number(process.env.TEST_IMAGE_ID);
const videoId = Number(process.env.TEST_VIDEO_ID);

const sockets = [];

let passed = 0;
const TOTAL = 12;

function pass(message) {
  passed++;
  console.log(`PASS: ${message}`);
}

async function request(endpoint, token, options = {}) {
  const response = await fetch(
    `${BASE_URL}${endpoint}`,
    {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout(10000),
    },
  );

  const body = await response.json();

  return {
    status: response.status,
    body,
  };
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

    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);

    socket.connect();
  });
}

async function joinRoom(socket) {
  const result = await socket
    .timeout(5000)
    .emitWithAck("join_mentoring", {
      mentoring_id: 2,
    });

  assert.equal(result.success, true);
}

function waitForMessage(socket, text) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("new_message", listener);
      reject(new Error("Message delivery timeout"));
    }, 10000);

    function listener(message) {
      if (
        message.mentoring_id === 2 &&
        message.message_text === text
      ) {
        clearTimeout(timer);
        socket.off("new_message", listener);
        resolve(message);
      }
    }

    socket.on("new_message", listener);
  });
}

async function sendMessage(token, type, text, mentoringId = 2) {
  return request(
    `/api/messages/${mentoringId}`,
    token,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message_type: type,
        message_text: text,
      }),
    },
  );
}

async function run() {
  assert.ok(studentToken);
  assert.ok(mentorToken);
  assert.ok(imageId > 0);
  assert.ok(videoId > 0);

  const studentSocket = await connectSocket(studentToken);
  const mentorSocket = await connectSocket(mentorToken);

  await joinRoom(studentSocket);
  await joinRoom(mentorSocket);

  pass("Existing Socket.IO connections and rooms");

  const studentBefore = await request(
    "/api/mentorings/student/dashboard",
    studentToken,
  );

  assert.equal(studentBefore.status, 200);

  const mentorBefore = await request(
    "/api/mentorings/mentor/dashboard",
    mentorToken,
  );

  assert.equal(mentorBefore.status, 200);

  const studentMedia = studentBefore.body.mentorings.find(
    (item) => item.mentoring_id === 2,
  );

  const mentorMedia = mentorBefore.body.active_mentorings.find(
    (item) => item.mentoring_id === 2,
  );

  assert.ok(studentMedia);
  assert.ok(mentorMedia);

  assert.equal(studentMedia.last_message_type, "video");
  assert.equal(mentorMedia.last_message_type, "video");

  pass("Student dashboard recognizes video preview");
  pass("Mentor dashboard recognizes video preview");

  const text = `Media regression text ${Date.now()}`;

  const [sentText, receivedText] = await Promise.all([
    sendMessage(studentToken, "text", text),
    waitForMessage(mentorSocket, text),
  ]);

  assert.equal(sentText.status, 201);
  assert.equal(sentText.body.data.message_type, "text");
  assert.equal(sentText.body.data.media_url, null);

  pass("Existing text message API");

  assert.equal(receivedText.id, sentText.body.data.id);

  pass("Text message delivered in real-time");

  const link = `https://example.com/codelearn/${Date.now()}`;

  const [sentLink, receivedLink] = await Promise.all([
    sendMessage(mentorToken, "link", link),
    waitForMessage(studentSocket, link),
  ]);

  assert.equal(sentLink.status, 201);
  assert.equal(sentLink.body.data.message_type, "link");
  assert.equal(sentLink.body.data.media_url, null);

  pass("Existing link message API");

  assert.equal(receivedLink.id, sentLink.body.data.id);

  pass("Link message delivered in real-time");

  const history = await request(
    "/api/messages/2",
    studentToken,
  );

  assert.equal(history.status, 200);

  const messages = history.body.messages;

  assert.ok(
    messages.some(
      (item) => item.id === sentText.body.data.id,
    ),
  );

  assert.ok(
    messages.some(
      (item) => item.id === sentLink.body.data.id,
    ),
  );

  assert.ok(
    messages.some(
      (item) =>
        item.id === imageId &&
        item.message_type === "image",
    ),
  );

  assert.ok(
    messages.some(
      (item) =>
        item.id === videoId &&
        item.message_type === "video",
    ),
  );

  pass("Mixed text, link, image and video history");

  const studentAfter = await request(
    "/api/mentorings/student/dashboard",
    studentToken,
  );

  assert.equal(studentAfter.status, 200);

  const studentItem = studentAfter.body.mentorings.find(
    (item) => item.mentoring_id === 2,
  );

  assert.equal(studentItem.last_message, link);
  assert.equal(studentItem.last_message_type, "link");

  pass("Student dashboard latest message updated");

  const mentorAfter = await request(
    "/api/mentorings/mentor/dashboard",
    mentorToken,
  );

  assert.equal(mentorAfter.status, 200);

  const mentorItem = mentorAfter.body.active_mentorings.find(
    (item) => item.mentoring_id === 2,
  );

  assert.equal(mentorItem.last_message, link);
  assert.equal(mentorItem.last_message_type, "link");

  pass("Mentor dashboard latest message updated");

  const expired = await sendMessage(
    mentorToken,
    "text",
    "Expired regression test",
    1,
  );

  assert.equal(expired.status, 403);

  pass("Existing expired chat protection");

  const healthResponse = await fetch(
    `${BASE_URL}/api/health`,
    {
      signal: AbortSignal.timeout(5000),
    },
  );

  assert.equal(healthResponse.status, 200);

  const health = await healthResponse.json();

  assert.equal(health.database, "connected");

  pass("Server and database remain healthy");

  console.log(`\nRESULT: ${passed}/${TOTAL} PASS`);
}

run()
  .catch((error) => {
    console.error("\nFAIL:", error.message);
    console.log(`RESULT: ${passed}/${TOTAL} PASS`);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((socket) => socket.disconnect());
  });