const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const BASE = "http://localhost:3001/api/mentor-certificates";

const owner = process.env.MENTOR_CERT_OWNER_TOKEN;
const other = process.env.MENTOR_CERT_OTHER_TOKEN;

const testName = "Ownership Test " + randomUUID();

let certificateId = null;
let passed = 0;

function pass(message) {
  passed++;
  console.log("[PASS] " + message);
}

async function api(token, method = "GET", id = null, body) {
  const response = await fetch(
    id === null ? BASE : `${BASE}/${id}`,
    {
      method,
      headers: {
        Authorization: "Bearer " + token
      },
      body,
      signal: AbortSignal.timeout(30000)
    }
  );

  const raw = await response.text();

  return {
    status: response.status,
    data: raw ? JSON.parse(raw) : null
  };
}

async function list(token) {
  const result = await api(token);

  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.data.certificates));

  return result.data.certificates
    .sort((a, b) => a.id - b.id);
}

// Create a valid standalone test PDF.
// No existing certificate PDF is reused.

function createTestPdf() {
  const content =
    "BT /F1 24 Tf 50 700 Td (CodeLearn Ownership Test) Tj ET\n";

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [0];

  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));

    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xref = Buffer.byteLength(pdf);

  pdf += `xref\n0 ${offsets.length}\n`;
  pdf += "0000000000 65535 f \n";

  offsets.slice(1).forEach(offset => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });

  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\n`;
  pdf += `startxref\n${xref}\n%%EOF\n`;

  return Buffer.from(pdf);
}

async function run() {
  assert.ok(owner && other);

  const ownerBefore = await list(owner);
  const otherBefore = await list(other);

  try {
    // TEST 1: upload temporary certificate.

    const form = new FormData();

    form.append("certificate_name", testName);

    form.append(
      "certificate_pdf",
      new Blob(
        [createTestPdf()],
        { type: "application/pdf" }
      ),
      "ownership-test.pdf"
    );

    const uploaded = await api(
      owner, "POST", null, form
    );

    assert.ok(
      [200, 201].includes(uploaded.status),
      JSON.stringify(uploaded.data)
    );

    const created = (await list(owner)).find(
      item => item.certificate_name === testName
    );

    assert.ok(created);

    certificateId = created.id;

    assert.ok(Number.isSafeInteger(certificateId));

    assert.ok(
      !ownerBefore.some(
        item => item.id === certificateId
      )
    );

    pass("Temporary certificate uploaded by owner");

    // TEST 2: other mentor cannot list it.

    const otherCertificates = await list(other);

    assert.ok(
      !otherCertificates.some(
        item => item.id === certificateId
      )
    );

    pass("Other mentor cannot list owner's certificate");

    // TEST 3: cross-owner DELETE is denied.

    const denied = await api(
      other, "DELETE", certificateId
    );

    assert.ok(
      [403, 404].includes(denied.status),
      "Unexpected cross-owner DELETE status: " +
        denied.status
    );

    pass("Cross-owner DELETE rejected (HTTP " +
      denied.status + ")");

    // TEST 4: owner's certificate remains intact.

    const ownerAfter = await list(owner);

    assert.deepEqual(
      ownerAfter.find(
        item => item.id === certificateId
      ),
      created
    );

    pass("Certificate remains intact after unauthorized DELETE");

    // TEST 5: owner can delete own certificate.

    const deleted = await api(
      owner, "DELETE", certificateId
    );

    assert.ok(
      [200, 204].includes(deleted.status)
    );

    assert.ok(
      !(await list(owner)).some(
        item => item.id === certificateId
      )
    );

    certificateId = null;

    pass("Owner can delete own certificate");

    // TEST 6: verify existing certificate lists.

    assert.deepEqual(await list(owner), ownerBefore);
    assert.deepEqual(await list(other), otherBefore);

    pass("Existing certificates preserved");

    console.log("\n==============================");
    console.log(`RESULT: ${passed}/6 TESTS PASSED`);
    console.log("==============================");

  } finally {
    // Cleanup only the uniquely named test certificate.

    const remaining = (await list(owner)).filter(
      item => item.certificate_name === testName &&
        !ownerBefore.some(old => old.id === item.id)
    );

    for (const item of remaining) {
      const cleanup = await api(
        owner, "DELETE", item.id
      );

      assert.ok(
        [200, 204].includes(cleanup.status),
        "Test certificate cleanup failed"
      );

      console.log("[CLEANUP] Test certificate " + item.id);
    }
  }
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});
