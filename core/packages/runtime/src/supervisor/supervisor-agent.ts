import {
SupervisionTask
} from "./supervision-task";


export class SupervisorAgent {


private tasks:
Map<string,SupervisionTask>;



constructor(){

this.tasks =
new Map();

}



createTask(

goal:string,

agents:string[]

){


const task:SupervisionTask={


id:
crypto.randomUUID(),


goal,


agents,


status:
"idle",


createdAt:
new Date()


};


this.tasks.set(
task.id,
task
);


return task;

}




start(

id:string

){


const task =
this.tasks.get(id);


if(!task){

throw new Error(
"Supervision task not found"
);

}

if(task.status !== "idle"){

throw new Error(
`Cannot start supervision task ${id} in status: ${task.status}`
);

}


task.status =
"running";


return task;

}





complete(

id:string,

result:unknown

){


const task =
this.tasks.get(id);


if(!task){

throw new Error(
"Supervision task not found"
);

}

if(task.status === "completed"){

throw new Error(
`Cannot complete supervision task ${id} in status: ${task.status}`
);

}


task.status =
"completed";


task.result =
result;


return task;

}




list(){

return Array.from(
this.tasks.values()
);

}


}
