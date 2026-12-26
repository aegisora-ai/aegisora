export interface PlanStep {

id:string;

goalId:string;

description:string;

order:number;

completed:boolean;

// The exact provider output and tool input a prior attempt escalated
// on, kept so a resume re-authorizes that same payload instead of
// regenerating one that would no longer hash to the approved request.
pendingAuthorization?:{

provider:string;

model:string;

reasoning:string;

toolInput:unknown;

};

}

export interface AgentPlan {

id:string;

goalId:string;

steps:PlanStep[];

createdAt:Date;

}
