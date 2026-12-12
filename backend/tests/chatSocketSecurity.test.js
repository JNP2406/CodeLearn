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
  assert.ok(data.token);

  return data.token;
}

function createSocket(token) {
  const socket = io(BASE_URL, {
    auth: token ? { token } : {},
    transports: ["websocket"],
    autoConnect: false,
    reconnection: false,
    timeout: 5000,
  });

  sockets.push(socket);

  return socket;
}

function connectSocket(socket) {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    socket.connect();
  });
}

async function expectConnectionError(token, expectedMessage) {
  const socket = createSocket(token);

  await assert.rejects(
    connectSocket(socket),
    (error) => error.message === expectedMessage,
  );

  socket.disconnect();
}

function socketRequest(socket, event, mentoringId) {
  return socket.timeout(5000).emitWithAck(event, {
    mentoring_id: mentoringId,
  });
}

async function run() {
  await expectConnectionError(
    null,
    "Authorization token is required",
  );

  console.log("PASS: Connection without JWT rejected");

  await expectConnectionError(
    "invalid-token",
    "Invalid or expired token",
  );

  console.log("PASS: Invalid JWT rejected");

  const mentorToken = process.env.MENTOR_TOKEN;
  assert.ok(mentorToken, "MENTOR_TOKEN required");

  const studentToken = process.env.DEMO_TOKEN;
  assert.ok(studentToken, "DEMO_TOKEN required");

  const mentorSocket = createSocket(mentorToken);

  await connectSocket(mentorSocket);

  const firstJoin = await socketRequest(
    mentorSocket,
    "join_mentoring",
    2,
  );

  assert.equal(firstJoin.success, true);

  const invalidJoin = await socketRequest(
    mentorSocket,
    "join_mentoring",
    -1,
  );

  assert.equal(invalidJoin.success, false);

  console.log("PASS: Invalid mentoring ID rejected");

  const leave = await socketRequest(
    mentorSocket,
    "leave_mentoring",
    2,
  );

  assert.equal(leave.success, true);

  console.log("PASS: Leave mentoring room successful");

  mentorSocket.disconnect();

  await connectSocket(mentorSocket);

  const rejoin = await socketRequest(
    mentorSocket,
    "join_mentoring",
    2,
  );

  assert.equal(rejoin.success, true);

  console.log("PASS: Reconnect and rejoin successful");

  const response = await fetch(
    `${BASE_URL}/api/messages/1`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${studentToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message_type: "text",
        message_text: "Expired mentoring security test",
      }),
    },
  );

  const data = await response.json();

  assert.equal(response.status, 403);
  assert.equal(
    data.message,
    "This mentoring has ended. Chat is read-only.",
  );

  console.log("PASS: Expired mentoring remains read-only");

  const historyResponse = await fetch(
    `${BASE_URL}/api/messages/2`,
    {
      headers: {
        Authorization: `Bearer ${mentorToken}`,
      },
    },
  );

  const history = await historyResponse.json();

  assert.equal(historyResponse.status, 200);
  assert.equal(history.can_chat, true);
  assert.ok(Array.isArray(history.messages));

  console.log("PASS: REST API chat history remains functional");

  console.log("\nALL SOCKET SECURITY TESTS PASSED");
}

run()
  .catch((error) => {
    console.error("\nTEST FAILED:", error.message);
    process.exitCode = 1;
  })
  .finally(() => {
    sockets.forEach((socket) => socket.disconnect());
  });