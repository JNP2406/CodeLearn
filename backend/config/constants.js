module.exports = {
  QUIZ_PASSING_PERCENTAGE: parseInt(process.env.QUIZ_PASSING_PERCENTAGE || "80", 10),
  SESSION_DEADLINE_DAYS: parseInt(process.env.SESSION_DEADLINE_DAYS || "7", 10),
  MAX_ACTIVE_MENTEES: parseInt(process.env.MAX_ACTIVE_MENTEES || "3", 10),
  DAYS_PER_SESSION: parseInt(process.env.DAYS_PER_SESSION || "7", 10),
};
