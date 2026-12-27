import type {
ProviderName
} from "../../providers";

import {
AgentMemory
} from "../../memory";


export interface AgentConfig {

id:string;

name:string;

description?:string;

metadata?:Record<string,unknown>;

provider?:ProviderName;

model?:string;

}


export interface AgentState {

status:
"idle" |
"running" |
"completed" |
"failed" |
"stopped";

}


export class Agent {


  readonly id!:string;

readonly name:string;

readonly provider?:ProviderName;

readonly model?:string;


private state:AgentState;


private memory:AgentMemory;



  constructor(
    config:AgentConfig
  ){

    Object.defineProperty(this, "id", {
      value: config.id,
      writable: false,
      enumerable: true,
      configurable: false,
    });

    this.name =
      config.name;

    this.provider =
      config.provider;

    this.model =
      config.model;

    this.state = {
      status:"idle"
    };

    this.memory =
      new AgentMemory();
  }

private transition(
nextStatus: AgentState["status"]
){

const current =
this.state.status;

const allowed: Record<
AgentState["status"],
AgentState["status"][]
> = {

idle: [
"running"
],

running: [
"completed",
"failed",
"stopped",
"idle"
],

completed: [],

failed: [],

stopped: []

};

if (
!allowed[current].includes(nextStatus)
){

throw new Error(
`Illegal agent lifecycle transition: ${current} -> ${nextStatus}`
);

}

this.state.status =
nextStatus;

}


/**
 * Start execution
 */

start(){

this.transition(
"running"
);

}



/**
 * Complete execution
 */

complete(){

this.transition(
"completed"
);

}



/**
 * Fail execution
 */

fail(){

this.transition(
"failed"
);

}

/**
 * Stop execution
 */
stop(){

this.transition(
"stopped"
);

}



/**
 * Return to idle after an enforcement escalation (ESCALATE), so the
 * same goal can be retried once a reviewer resolves the pending
 * approval. Unlike fail(), this is not a terminal state: an
 * escalation is an expected governance pause, not a crash.
 */

escalate(){

this.transition(
"idle"
);

}



/**
 * Current state
 */

getState(){

return {
status:
this.state.status
};

}



/**
 * Store memory
 */

remember(
key:string,
value:unknown
){

this.memory.set(
key,
value
);

}



/**
 * Retrieve memory
 */

recall(
key:string
){

return this.memory.get(key);

}



/**
 * List memories
 */

memories(){

return this.memory.list();

}


}
