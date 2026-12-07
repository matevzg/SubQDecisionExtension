export const subqDecisionProvider = {
  id: "subq-decisions",
  contractVersion: 2,
  async evaluate(batch, context) {
    context.signal.throwIfAborted();
    const { evaluateSubqDecision } = await import("./decision-provider.runtime.js");
    context.signal.throwIfAborted();
    return evaluateSubqDecision(batch, context);
  },
};
