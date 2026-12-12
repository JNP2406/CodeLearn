const { io } = require("socket.io-client");
const assert = require("node:assert/strict");

const BASE_URL = "http://localhost:3001";

const sockets = [];

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });

  const data = await response.json();

  assert.ok(response.ok, data.message);
  assert.ok(data.token, "Token not received");

  return data.token;
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, {
      auth: { token },
      transports: ["websocket"],
      reconnection: false,
      timeout: 5000,
    });

    sockets.push(socket);

    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

function socketRequest(socket, event, mentoringId) {
  return socket.timeout(5000).emitWithAck(event, {
    mentoring_id: mentoringId,
  });
}

function waitForMessage(socket, messageText) {
  return new Promise((resolve, reject) => {
    const handler = (message) => {
      if (message.message_text === messageText) {
        clearTimeout(timer);
        socket.off("new_message", handler);
        resolve(message);
      }
    };

    const timer = setTimeout(() => {
      socket.off("new_message", handler);
      reject(new Error("Real-time message timeout"));
    }, 5000);

    socket.on("new_message", handler);
  });
}

async function sendMessage(token, mentoringId, messageText) {
  const response = await fetch(
    `${BASE_URL}/api/messages/${mentoringId}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message_type: "text",
        message_text: messageText,
      }),
    },
  );

  const data = await response.json();

  assert.equal(response.status, 201, data.message);

  return data.data;
}

async function run() {
  const jnpToken = process.env.TEST_JNP_TOKEN;

  assert.ok(jnpToken, "TEST_JNP_TOKEN is required");

  const mentorToken = process.env.MENTOR_TOKEN;
  assert.ok(mentorToken, "MENTOR_TOKEN required");

  const studentToken = process.env.DEMO_TOKEN;
  assert.ok(studentToken, "DEMO_TOKEN required");

  const mentorSocket = await connectSocket(mentorToken);
  const jnpSocket = await connectSocket(jnpToken);
  const studentSocket = await connectSocket(studentToken);

  console.log("PASS: All authenticated sockets connected");

  const mentorJoin = await socketRequest(
    mentorSocket,
    "join_mentoring",
    2,
  );

  assert.equal(mentorJoin.success, true);

  console.log("PASS: Mentor joined mentoring room 2");

  const jnpJoin = await socketRequest(
    jnpSocket,
    "join_mentoring",
    2,
  );

  assert.equal(jnpJoin.success, true);

  console.log("PASS: JNP joined mentoring room 2");

  const unauthorizedJoin = await socketRequest(
    studentSocket,
    "join_mentoring",
    2,
  );

  assert.equal(unauthorizedJoin.success, false);

  console.log("PASS: Unauthorized room access rejected");

  const expiredJoin = await socketRequest(
    studentSocket,
    "join_mentoring",
    1,
  );

  assert.equal(expiredJoin.success, true);

  console.log("PASS: Expired mentoring history room accessible");

  let unauthorizedMessages = 0;

  studentSocket.on("new_message", () => {
    unauthorizedMessages++;
  });

  const mentorText = `Real-time Mentor Test ${Date.now()}`;

  const mentorStart = Date.now();

  const [receivedByJnp, mentorEcho, savedByMentor] =
    await Promise.all([
      waitForMessage(jnpSocket, mentorText),
      waitForMessage(mentorSocket, mentorText),
      sendMessage(mentorToken, 2, mentorText),
    ]);

  assert.equal(receivedByJnp.id, savedByMentor.id);
  assert.equal(mentorEcho.id, savedByMentor.id);
  assert.equal(receivedByJnp.sender_id, 2);

  console.log(
    `PASS: Mentor to Student real-time delivery (${Date.now() - mentorStart} ms)`,
  );

  const studentText = `Real-time Student Test ${Date.now()}`;

  const studentStart = Date.now();

  const [receivedByMentor, studentEcho, savedByStudent] =
    await Promise.all([
      waitForMessage(mentorSocket, studentText),
      waitForMessage(jnpSocket, studentText),
      sendMessage(jnpToken, 2, studentText),
    ]);

  assert.equal(receivedByMentor.id, savedByStudent.id);
  assert.equal(studentEcho.id, savedByStudent.id);
  assert.equal(receivedByMentor.sender_id, 3);

  console.log(
    `PASS: Student to Mentor real-time delivery (${Date.now() - studentStart} ms)`,
  );

  await new Promise((resolve) => setTimeout(resolve, 500));

  assert.equal(unauthorizedMessages, 0);

  console.log("PASS: Private room message isolation");

  console.log("\nALL REAL-TIME CHAT TESTS PASSED");
}

run()
  .catch((error) => {
    console.error("\nTEST FAILED:", error.message);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((socket) => socket.disconnect());
  });