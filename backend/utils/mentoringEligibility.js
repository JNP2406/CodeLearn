async function getStudentEligibility(connection, studentId) {
  const [activeMentorings] = await connection.query(
    `
      SELECT mentor_id, course_id
      FROM mentorings
      WHERE student_id = ?
      AND status = 'active'
    `,
    [studentId],
  );

  const [pendingRequests] = await connection.query(
    `
      SELECT DISTINCT mentor_id
      FROM mentoring_requests
      WHERE student_id = ?
      AND status = 'pending'
    `,
    [studentId],
  );

  return {
    activeMentorIds: new Set(
      activeMentorings.map((item) => Number(item.mentor_id)),
    ),
    activeCourseIds: new Set(
      activeMentorings.map((item) => Number(item.course_id)),
    ),
    pendingMentorIds: new Set(
      pendingRequests.map((item) => Number(item.mentor_id)),
    ),
  };
}

function applyMentoringEligibility(mentors, eligibility) {
  return mentors.map((mentor) => {
    const mentorId = Number(mentor.id);

    let mentorBlockReason = null;

    if (eligibility.activeMentorIds.has(mentorId)) {
      mentorBlockReason =
        "You already have active mentoring with this mentor";
    } else if (eligibility.pendingMentorIds.has(mentorId)) {
      mentorBlockReason =
        "You already have a pending request with this mentor";
    }

    const specializations = mentor.specializations.map((course) => {
      let courseBlockReason = mentorBlockReason;

      if (
        courseBlockReason === null &&
        eligibility.activeCourseIds.has(Number(course.course_id))
      ) {
        courseBlockReason =
          "You already have active mentoring for this course";
      }

      return {
        ...course,
        can_request: courseBlockReason === null,
        request_block_reason: courseBlockReason,
      };
    });

    const hasAvailableCourse = specializations.some(
      (course) => course.can_request,
    );

    let requestBlockReason = mentorBlockReason;

    if (requestBlockReason === null && !hasAvailableCourse) {
      requestBlockReason =
        specializations.length === 0
          ? "Mentor has no specialization"
          : "No available courses for mentoring";
    }

    return {
      ...mentor,
      can_request: requestBlockReason === null,
      request_block_reason: requestBlockReason,
      specializations,
    };
  });
}

module.exports = {
  getStudentEligibility,
  applyMentoringEligibility,
};