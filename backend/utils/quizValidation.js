function validateQuizAnswers(
  answers,
  questions,
  options,
  isDemo = false,
) {
  if (!Array.isArray(answers)) {
    return {
      error: "Answers must be an array",
    };
  }

  const questionIds = new Set(
    questions.map((question) => Number(question.id)),
  );

  const optionMap = new Map(
    options.map((option) => [
      Number(option.id),
      option,
    ]),
  );

  const seenQuestions = new Set();
  const validatedAnswers = [];

  let correctAnswers = 0;

  for (const answer of answers) {
    if (
      !answer ||
      typeof answer !== "object" ||
      !Number.isSafeInteger(answer.question_id) ||
      !Number.isSafeInteger(answer.option_id) ||
      answer.question_id <= 0 ||
      answer.option_id <= 0
    ) {
      return {
        error: "Invalid answer format",
      };
    }

    const questionId = answer.question_id;
    const optionId = answer.option_id;

    if (!questionIds.has(questionId)) {
      return {
        error: "Question does not belong to this session",
      };
    }

    if (seenQuestions.has(questionId)) {
      return {
        error: "Duplicate question answer",
      };
    }

    const option = optionMap.get(optionId);

    if (
      !option ||
      Number(option.question_id) !== questionId
    ) {
      return {
        error: "Option does not belong to this question",
      };
    }

    seenQuestions.add(questionId);

    validatedAnswers.push({
      question_id: questionId,
      option_id: optionId,
    });

    if (Number(option.is_correct) === 1) {
      correctAnswers++;
    }
  }

  if (
    !isDemo &&
    seenQuestions.size !== questionIds.size
  ) {
    return {
      error: "All questions must be answered",
    };
  }

  return {
    error: null,
    answers: validatedAnswers,
    correctAnswers,
  };
}

module.exports = {
  validateQuizAnswers,
};