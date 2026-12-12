const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

process.chdir(path.resolve(__dirname, ".."));

const db = require("../db");

let passed = 0;

function pass(message) {
  passed++;
  console.log(`[PASS] ${message}`);
}

async function run() {
  const connection = await db.getConnection();

  async function query(sql, params = []) {
    const [rows] = await connection.query(sql, params);
    return rows;
  }

  const tables = [
    "courses",
    "student_certificates",
    "case_study_reviews",
    "mentorings",
    "case_studies"
  ];

  const original = {};

  async function snapshot(table) {
    return query(
      "SELECT * FROM ?? ORDER BY id",
      [table]
    );
  }

  try {
    for (const table of tables) {
      original[table] = await snapshot(table);
    }

    await query(`
      CREATE TEMPORARY TABLE courses (
        id INT PRIMARY KEY,
        name VARCHAR(100) NOT NULL
      )
    `);

    await query(`
      INSERT INTO courses VALUES
        (1, 'Python'),
        (2, 'C')
    `);

    await query(`
      CREATE TEMPORARY TABLE mentorings (
        id INT PRIMARY KEY,
        student_id INT NOT NULL,
        mentor_id INT NOT NULL,
        course_id INT NOT NULL,
        include_final_project TINYINT NOT NULL,
        status VARCHAR(20)
      )
    `);

    await query(`
      CREATE TEMPORARY TABLE case_studies (
        id INT PRIMARY KEY,
        course_id INT NOT NULL
      )
    `);

    await query(`
      CREATE TEMPORARY TABLE case_study_reviews (
        id INT PRIMARY KEY,
        mentoring_id INT NOT NULL,
        case_study_id INT NOT NULL,
        status VARCHAR(20)
      )
    `);

    await query(`
      CREATE TEMPORARY TABLE student_certificates (
        id INT PRIMARY KEY AUTO_INCREMENT,
        student_id INT NOT NULL,
        mentor_id INT NOT NULL,
        course_id INT NOT NULL,
        review_id INT NOT NULL UNIQUE,
        certificate_id VARCHAR(100) NOT NULL UNIQUE,
        pdf_url TEXT,
        claimed_at DATETIME
      )
    `);

    await query(`
      INSERT INTO case_studies VALUES
        (1, 1),
        (2, 2)
    `);

    await query(`
      INSERT INTO mentorings VALUES
        (101, 3, 2, 2, 1, 'completed'),
        (102, 5, 2, 1, 1, 'completed'),
        (103, 1, 2, 1, 1, 'active'),
        (104, 4, 2, 1, 1, 'expired'),
        (105, 7, 2, 1, 0, 'completed'),
        (106, 8, 2, 1, 1, 'completed'),
        (107, 9, 2, 1, 1, 'completed'),
        (108, 10, 2, 1, 1, 'completed')
    `);

    await query(`
      INSERT INTO case_study_reviews VALUES
        (101, 101, 2, 'approved'),
        (102, 102, 1, 'not_approved'),
        (103, 103, 1, 'approved'),
        (104, 104, 1, 'approved'),
        (105, 105, 1, 'approved'),
        (106, 106, 1, 'under_review'),
        (107, 107, 2, 'approved')
    `);

    const filename = path.resolve(
      "routes/certificates.js"
    );

    const source = fs.readFileSync(filename, "utf8");
    const localRequire = createRequire(filename);
    const routeModule = { exports: {} };

    function testRequire(name) {
      if (name === "../db") {
        return connection;
      }

      if (name === "../middleware/authMiddleware") {
        return (req, res, next) => next();
      }

      return localRequire(name);
    }

    new Function(
      "require", "module", "exports", source
    )(
      testRequire,
      routeModule,
      routeModule.exports
    );

    const router = routeModule.exports;

    const layer = router.stack.find(item =>
      item.route &&
      item.route.path === "/course/:courseId/claim" &&
      item.route.methods.post
    );

    assert.ok(layer, "Claim route not found");

    const handler = layer.route.stack.at(-1).handle;

    async function claim(
      studentId,
      courseId,
      expected,
      role = "student"
    ) {
      const result = {
        status: 200,
        data: null
      };

      await handler(
        {
          user: {
            id: studentId,
            role
          },
          params: {
            courseId: String(courseId)
          }
        },
        {
          status(code) {
            result.status = code;
            return this;
          },
          json(data) {
            result.data = data;
            return this;
          }
        }
      );

      assert.ok(
        [].concat(expected).includes(result.status),
        `HTTP ${result.status}: ${JSON.stringify(result.data)}`
      );

      return { ...result.data, httpStatus: result.status };
    }

    console.log("[SETUP] Isolated certificate fixtures ready");

    // TEST 1
    for (const invalid of [
      "abc",
      "0",
      "-1",
      "2abc",
      "2.0",
      "2e0",
      "0x2",
      " 2 ",
      "2147483648"
    ]) {
      await claim(3, invalid, 400);
    }

    pass("Invalid course IDs rejected");

    // TEST 2
    await claim(2, 2, 403, "mentor");
    pass("Mentor cannot claim student certificate");

    // TEST 3
    await claim(5, 1, 403);
    pass("Not approved review rejected");

    // TEST 4
    await claim(1, 1, 403);
    pass("Active mentoring rejected");

    // TEST 5
    await claim(4, 1, 403);
    pass("Expired mentoring rejected");

    // TEST 6
    await claim(7, 1, 403);
    pass("Mentoring without final project rejected");

    // TEST 7
    await claim(8, 1, 403);
    pass("Under review case study rejected");

    // TEST 8
    await claim(9, 1, 403);
    pass("Cross-course case study rejected");

    // TEST 9
    await claim(10, 1, 403);
    pass("Missing case study review rejected");

    // TEST 10
    await claim(3, 1, 403);
    pass("Approval for another course cannot be reused");

    // TEST 11
    await claim(5, 2, 403);
    pass("Another student's approval cannot be reused");

    // TEST 12
    assert.deepEqual(
      await snapshot("student_certificates"),
      []
    );

    pass("Rejected claims create no certificates");

    // TEST 13
    const result = await claim(3, 2, 201);

    const certificate = result.certificate;

    assert.equal(certificate.student_id, 3);
    assert.equal(certificate.mentor_id, 2);
    assert.equal(certificate.course_id, 2);
    assert.equal(certificate.course_name, "C");
    assert.equal(certificate.review_id, 101);
    assert.ok(certificate.certificate_id);
    assert.ok(certificate.claimed_at);

    const created = await snapshot(
      "student_certificates"
    );

    assert.equal(created.length, 1);
    assert.equal(created[0].id, certificate.id);

    pass("Eligible student successfully claims certificate");

    // TEST 14
    const repeated = await claim(3, 2, 200);

    assert.deepEqual(
      repeated.certificate,
      certificate
    );

    assert.deepEqual(
      await snapshot("student_certificates"),
      created
    );

    pass("Repeated claim preserves existing certificate");

    // TEST 15: Concurrent fresh claim.
    await query(`
      INSERT INTO mentorings VALUES
        (109, 11, 2, 1, 1, 'completed')
    `);

    await query(`
      INSERT INTO case_study_reviews VALUES
        (109, 109, 1, 'approved')
    `);

    const concurrent = await Promise.all(
      Array.from(
        { length: 12 },
        () => claim(11, 1, [200, 201])
      )
    );

    assert.equal(
      concurrent.filter(
        row => row.httpStatus === 201
      ).length,
      1
    );

    assert.equal(
      concurrent.filter(
        row => row.httpStatus === 200
      ).length,
      11
    );

    pass("Concurrent claims return one HTTP 201 and eleven HTTP 200");

    // TEST 16: All responses reference the same certificate.
    const concurrentCertificate = concurrent[0].certificate;

    for (const response of concurrent) {
      assert.deepEqual(
        response.certificate,
        concurrentCertificate
      );
    }

    const concurrentRows = await query(`
      SELECT *
      FROM student_certificates
      WHERE review_id = 109
    `);

    assert.equal(concurrentRows.length, 1);

    assert.deepEqual(
      {
        ...concurrentRows[0],
        course_name: "Python"
      },
      concurrentCertificate
    );

    pass("Concurrent claims create exactly one certificate");

    // TEST 17: Preserve certificate identity and timestamp.
    const repeatConcurrent = await claim(11, 1, 200);

    assert.deepEqual(
      repeatConcurrent.certificate,
      concurrentCertificate
    );

    const firstCertificate = await claim(3, 2, 200);

    assert.deepEqual(
      firstCertificate.certificate,
      certificate
    );

    pass("Repeated claims preserve all certificate identities");

    // TEST 18: Inconsistent certificate ownership.
    await query(`
      INSERT INTO mentorings VALUES
        (110, 12, 2, 1, 1, 'completed')
    `);

    await query(`
      INSERT INTO case_study_reviews VALUES
        (110, 110, 1, 'approved')
    `);

    await query(`
      INSERT INTO student_certificates (
        student_id,
        mentor_id,
        course_id,
        review_id,
        certificate_id,
        pdf_url,
        claimed_at
      )
      VALUES (
        13, 2, 1, 110,
        'TEST-OWNERSHIP-CONFLICT',
        '/certificates/codelearn-certificate.pdf',
        NOW()
      )
    `);

    const beforeConflict = await snapshot(
      "student_certificates"
    );

    const conflict = await claim(12, 1, 409);

    assert.equal(conflict.certificate, undefined);

    assert.deepEqual(
      await snapshot("student_certificates"),
      beforeConflict
    );

    pass("Inconsistent ownership returns conflict without exposing certificate");

  } finally {
    try {
      for (const table of tables) {
        await query(
          "DROP TEMPORARY TABLE IF EXISTS ??",
          [table]
        );
      }

      console.log("[CLEANUP] Temporary tables removed");

      // TEST 19
      if (Object.keys(original).length === tables.length) {
        for (const table of tables) {
          assert.deepEqual(
            await snapshot(table),
            original[table]
          );
        }

        pass("Original database records preserved");
      }

    } finally {
      connection.destroy();
      await db.end();
    }
  }

  assert.equal(passed, 19);

  console.log("\n==============================");
  console.log(`RESULT: ${passed}/19 TESTS PASSED`);
  console.log("==============================");
}

run().catch(error => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});
