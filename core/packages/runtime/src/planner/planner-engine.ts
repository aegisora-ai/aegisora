import {
AgentPlan,
PlanStep
} from "./plan";

import {
GoalManager
} from "../goal";

export class PlannerEngine {

private plans=
new Map<string,AgentPlan>();

constructor(

private goals:GoalManager

){}

createFromGoal(
goalId:string
){

const goal=
this.goals.get(goalId);

// Resuming the same goal (e.g. after an enforcement escalation) must
// continue the steps already completed, not replay their side
// effects under a fresh plan.id with every step reset to
// incomplete.
const inProgress=
this.findIncompletePlan(goalId);

if(inProgress){

return inProgress;

}

const tasks=
this.goals.tasks(goalId);

const steps:PlanStep[]=
tasks.map(
(task,index)=>({

id:task.id,

goalId,

description:task.description,

order:index+1,

completed:false

})
);

const plan:AgentPlan={

id:
crypto.randomUUID(),

goalId,

steps,

createdAt:
new Date()

};

this.plans.set(
plan.id,
plan
);

return plan;

}

private findIncompletePlan(
goalId:string
):AgentPlan|undefined{

for(
const plan of this.plans.values()
){

if(
plan.goalId===goalId &&
plan.steps.some(
step=>!step.completed
)
){

return plan;

}

}

return undefined;

}

nextStep(
planId:string
){

return this.get(planId)
.steps.find(
s=>!s.completed
);

}

completeStep(
planId:string,
stepId:string
){

const step=
this.get(planId)
.steps.find(
s=>s.id===stepId
);

if(step){

step.completed=true;

}

}

setPendingAuthorization(
planId:string,
stepId:string,
pendingAuthorization:PlanStep["pendingAuthorization"]
){

const step=
this.get(planId)
.steps.find(
s=>s.id===stepId
);

if(step){

step.pendingAuthorization=
pendingAuthorization;

}

}

get(
id:string
){

const plan=
this.plans.get(id);

if(!plan){

throw new Error(
"Plan not found"
);

}

return plan;

}

list(){

return Array.from(
this.plans.values()
);

}

}
