

export const RuntimeEventType = {


AGENT_CREATED:
"agent.created",


AGENT_STARTED:
"agent.started",


AGENT_COMPLETED:
"agent.completed",


AGENT_FAILED:
"agent.failed",


AGENT_STOPPED:
"agent.stopped",


AGENT_ESCALATED:
"agent.escalated",


TOOL_CALLED:
"tool.called",

AGENT_CALLED:
"agent.called"


} as const;



export type RuntimeEventTypeValue =
typeof RuntimeEventType[keyof typeof RuntimeEventType];
