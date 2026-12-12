const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

const BASE = "http://localhost:3001";

const PDF_URL =
  "/certificates/codelearn-certificate.pdf";

const owner = process.env.CERT_OWNER_TOKEN;
const other = process.env.CERT_OTHER_TOKEN;
const mentor = process.env.CERT_MENTOR_TOKEN;

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function api(endpoint, token, expected) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(
    `${BASE}${endpoint}`,
    {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(15000)
    }
  );

  assert.ok(
    [].concat(expected).includes(response.status),
    `${endpoint}: HTTP ${response.status}`
  );

  return {
    headers: response.headers,
    bytes: Buffer.from(await response.arrayBuffer())
  };
}

async function snapshot() {
  const [rows] = await db.query(
    "SELECT * FROM student_certificates ORDER BY id"
  );

  return rows;
}

async function run() {
  try {
    assert.ok(owner && other && mentor);

    const before = await snapshot();

    assert.ok(
      before.some(row => row.student_id === 3)
    );

    assert.ok(
      !before.some(row => row.student_id === 1)
    );

    console.log("[SETUP] Certificate ownership fixtures verified");

    // TEST 1: Original PDF integrity.
    const original = fs.readFileSync(
      "assets/student-certificates/codelearn-certificate.pdf"
    );

    const hash = createHash("sha256")
      .update(original)
      .digest("hex");

    assert.equal(original.length, 27019);

    assert.equal(
      hash,
      "797ea80be9e1ded67b4ee1b6a23e8596d42244acb8b7540f877a90f0e47efe67"
    );

    pass("Original universal PDF integrity preserved");

    // TEST 2: Authentication required.
    await api(PDF_URL, null, [401, 403]);

    pass("PDF download requires authentication");

    // TEST 3: Invalid token.
    await api(
      PDF_URL,
      "invalid-test-token",
      [401, 403]
    );

    pass("Invalid authentication token rejected");

    // TEST 4: Mentor access denied.
    await api(PDF_URL, mentor, 403);

    pass("Mentor cannot download student certificate");

    // TEST 5: Unclaimed student denied.
    await api(PDF_URL, other, 403);

    pass("Student without claimed certificate denied");

    // TEST 6: Ownership cannot be overridden.
    await api(
      `${PDF_URL}?student_id=3&user_id=3`,
      other,
      403
    );

    pass("Client-supplied student ID cannot bypass authorization");

    // TEST 7: Authorized owner downloads original PDF.
    const downloaded = await api(
      PDF_URL, owner, 200
    );

    assert.match(
      downloaded.headers.get("content-type") || "",
      /^application\/pdf\b/i
    );

    assert.ok(
      downloaded.bytes.equals(original)
    );

    assert.match(
      downloaded.headers.get("cache-control") || "",
      /no-store/i
    );

    pass("Certificate owner receives original PDF with protected cache policy");

    // TEST 8: Public static bypass removed.
    for (const token of [null, owner, other]) {
      await api(
        "/uploads/certificates/codelearn-certificate.pdf",
        token,
        404
      );
    }

    pass("Old public uploads URL no longer exposes PDF");

    // TEST 9: Other public PDF materials unaffected.
    const material = fs.readFileSync(
      "uploads/materials/c/session1.pdf"
    );

    const materialResponse = await api(
      "/materials/c/session1.pdf",
      null,
      200
    );

    assert.ok(
      materialResponse.bytes.equals(material)
    );

    pass("Existing course material PDF remains accessible");

    // TEST 10: Database integrity.
    assert.deepEqual(
      await snapshot(),
      before
    );

    pass("Original certificate records preserved");

    assert.equal(passed, 10);

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/10 TESTS PASSED`);
    console.log("==============================");

  } finally {
    await db.end();
  }
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});
