export interface PlanStep {

id:string;

goalId:string;

description:string;

order:number;

completed:boolean;

// Tool selected for this step once it completed, so a resumed plan
// can still tell which tools already ran and avoid repeating them.
tool?:string;

// The exact provider output and tool input a prior attempt escalated
// on, kept so a resume re-authorizes that same payload instead of
// regenerating one that would no longer hash to the approved request.
pendingAuthorization?:{

provider:string;

model:string;

reasoning:string;

toolInput:unknown;

// The tool this payload was authorized for, so a resume can refuse
// to send it to a different tool if selection picks one.
tool:string;

};

}

export interface AgentPlan {

id:string;

goalId:string;

steps:PlanStep[];

createdAt:Date;

}
