const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const BASE_URL = "http://localhost:3001";

const studentToken = process.env.STUDENT_TOKEN;
const mentorToken = process.env.MENTOR_TOKEN;
const demoToken = process.env.DEMO_TOKEN;

const imageId = Number(process.env.TEST_IMAGE_ID);
const videoId = Number(process.env.TEST_VIDEO_ID);

const testDir = path.join(
  process.env.TEMP,
  "codelearn-media-test",
);

const mediaRoot = path.join(
  __dirname,
  "..",
  "private_uploads",
  "chat",
);

let passed = 0;
const TOTAL = 18;

function pass(message) {
  passed++;
  console.log(`PASS: ${message}`);
}

function headers(token) {
  return token
    ? { Authorization: `Bearer ${token}` }
    : {};
}

async function expectStatus(
  name,
  response,
  expected,
) {
  const actual = response.status;

  await response.arrayBuffer();

  assert.equal(
    actual,
    expected,
    `${name}: expected ${expected}, received ${actual}`,
  );

  pass(`${name} — HTTP ${actual}`);
}

async function getMedia(
  messageId,
  token,
) {
  return fetch(
    `${BASE_URL}/api/messages/media/${messageId}`,
    {
      headers: headers(token),
      signal: AbortSignal.timeout(10000),
    },
  );
}

async function uploadMedia(
  mentoringId,
  token,
  buffer,
  filename,
  mimeType,
) {
  const form = new FormData();

  form.append(
    "media",
    new Blob([buffer], { type: mimeType }),
    filename,
  );

  return fetch(
    `${BASE_URL}/api/messages/${mentoringId}/media`,
    {
      method: "POST",
      headers: headers(token),
      body: form,
      signal: AbortSignal.timeout(60000),
    },
  );
}

function listMediaFiles() {
  return ["images", "videos"]
    .flatMap((directory) =>
      fs.readdirSync(
        path.join(mediaRoot, directory),
      ).map((filename) =>
        `${directory}/${filename}`,
      ),
    )
    .sort();
}

async function getHistoryIds() {
  const response = await fetch(
    `${BASE_URL}/api/messages/2`,
    {
      headers: headers(studentToken),
      signal: AbortSignal.timeout(10000),
    },
  );

  assert.equal(response.status, 200);

  const body = await response.json();

  return body.messages.map(
    (message) => message.id,
  );
}

async function run() {
  assert.ok(studentToken);
  assert.ok(mentorToken);
  assert.ok(demoToken);
  assert.ok(imageId > 0);
  assert.ok(videoId > 0);

  const image = fs.readFileSync(
    path.join(testDir, "test.jpg"),
  );

  const video = fs.readFileSync(
    path.join(testDir, "test.mp4"),
  );

  const beforeFiles = listMediaFiles();
  const beforeMessages = await getHistoryIds();

  await expectStatus(
    "Image access without token rejected",
    await getMedia(imageId),
    401,
  );

  await expectStatus(
    "Video access without token rejected",
    await getMedia(videoId),
    401,
  );

  await expectStatus(
    "Invalid token rejected",
    await getMedia(imageId, "invalid-token"),
    401,
  );

  await expectStatus(
    "Unauthorized image access rejected",
    await getMedia(imageId, demoToken),
    404,
  );

  await expectStatus(
    "Unauthorized video access rejected",
    await getMedia(videoId, demoToken),
    404,
  );

  await expectStatus(
    "Invalid message ID rejected",
    await getMedia(0, studentToken),
    400,
  );

  await expectStatus(
    "Nonexistent media rejected",
    await getMedia(2147483647, studentToken),
    404,
  );

  await expectStatus(
    "Upload without token rejected",
    await uploadMedia(
      2,
      null,
      image,
      "test.jpg",
      "image/jpeg",
    ),
    401,
  );

  await expectStatus(
    "Unauthorized upload rejected",
    await uploadMedia(
      2,
      demoToken,
      image,
      "test.jpg",
      "image/jpeg",
    ),
    404,
  );

  await expectStatus(
    "Expired mentoring upload rejected",
    await uploadMedia(
      1,
      mentorToken,
      image,
      "test.jpg",
      "image/jpeg",
    ),
    403,
  );

  await expectStatus(
    "Unsupported format rejected",
    await uploadMedia(
      2,
      studentToken,
      Buffer.from("CodeLearn test"),
      "test.txt",
      "text/plain",
    ),
    415,
  );

  await expectStatus(
    "Fake JPEG signature rejected",
    await uploadMedia(
      2,
      studentToken,
      Buffer.alloc(32, 65),
      "fake.jpg",
      "image/jpeg",
    ),
    415,
  );

  await expectStatus(
    "Fake MP4 signature rejected",
    await uploadMedia(
      2,
      mentorToken,
      Buffer.alloc(32, 65),
      "fake.mp4",
      "video/mp4",
    ),
    415,
  );

  await expectStatus(
    "Oversized image rejected",
    await uploadMedia(
      2,
      studentToken,
      Buffer.concat([
        image,
        Buffer.alloc(10 * 1024 * 1024),
      ]),
      "oversized.jpg",
      "image/jpeg",
    ),
    413,
  );

  await expectStatus(
    "Oversized video rejected",
    await uploadMedia(
      2,
      mentorToken,
      Buffer.concat([
        video,
        Buffer.alloc(50 * 1024 * 1024),
      ]),
      "oversized.mp4",
      "video/mp4",
    ),
    413,
  );

  const historyResponse = await fetch(
    `${BASE_URL}/api/messages/2`,
    {
      headers: headers(studentToken),
      signal: AbortSignal.timeout(10000),
    },
  );

  assert.equal(historyResponse.status, 200);

  const history = await historyResponse.json();

  const imageMessage = history.messages.find(
    (message) => message.id === imageId,
  );

  assert.ok(imageMessage);

  await expectStatus(
    "Public static media access rejected",
    await fetch(
      `${BASE_URL}/uploads/${imageMessage.media_url}`,
      {
        signal: AbortSignal.timeout(10000),
      },
    ),
    404,
  );

  await new Promise((resolve) =>
    setTimeout(resolve, 500),
  );

  assert.deepEqual(
    listMediaFiles(),
    beforeFiles,
  );

  pass("Rejected uploads leave no additional files");

  assert.deepEqual(
    await getHistoryIds(),
    beforeMessages,
  );

  pass("Rejected uploads create no database messages");

  console.log(`\nRESULT: ${passed}/${TOTAL} PASS`);
}

run().catch((error) => {
  console.error("\nFAIL:", error.message);
  console.log(`RESULT: ${passed}/${TOTAL} PASS`);
  process.exitCode = 1;
});