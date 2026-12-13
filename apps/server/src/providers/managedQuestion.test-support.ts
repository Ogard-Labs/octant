export const questionTool = {
  name: "octant_ask_user",
  inputSchema: { type: "object", properties: {} },
} as const;

const attachmentId = "14b46ad4-ff1c-41a8-82bc-29710a29cab9";
export const fileAnswer = {
  resultJson: JSON.stringify({
    answer: { answers: [{ questionId: "q0", customAnswer: "See the log and screenshot." }] },
    attachments: [
      { questionId: "q0", attachmentId, displayName: "log.txt" },
      { questionId: "q0", displayName: "screen.png", imageIndex: 1 },
    ],
  }),
  isError: false,
  questionFiles: [{ attachmentId, text: "first line\nsecond line" }],
  images: [{ mimeType: "image/png", data: "AQID" }],
} as const;
