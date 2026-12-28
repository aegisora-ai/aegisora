

import { RuntimeContext } from "../context/runtime-context";
import { Agent } from "../agent/core/agent";


export class AgentLifecycle {


constructor(
private context:RuntimeContext
){}

private requireAgent(id: string): void {
  const agent = this.context.agentRegistry.getById(id);
  if (!agent) {
    throw new Error(`Agent not found: ${id}`);
  }
}



create(
agent: Agent
){


this.context.agentRegistry.register(
agent
);



this.context.eventBus.emit({

id:

crypto.randomUUID(),

type:

"agent.created",

agentId: agent.id,

timestamp:

new Date(),

payload:{ name: agent.name }

});


return agent.id;


}




start(
id:string
){

this.requireAgent(id);

this.context.agentRegistry.updateStatus(
id,
"running"
);


this.context.eventBus.emit({

id:

crypto.randomUUID(),

type:

"agent.started",

agentId: id,

timestamp:

new Date(),

payload:{}

});


}




complete(
id:string
){

this.requireAgent(id);

this.context.agentRegistry.updateStatus(
id,
"completed"
);


this.context.eventBus.emit({

id:

crypto.randomUUID(),

type:

"agent.completed",

agentId: id,

timestamp:

new Date(),

payload:{}

});


}




fail(
id:string,
reason:string
){

this.requireAgent(id);

this.context.agentRegistry.updateStatus(
id,
"failed"
);


this.context.eventBus.emit({

id:

crypto.randomUUID(),

type:

"agent.failed",

agentId: id,

timestamp:

new Date(),

payload:{
reason
}

});


}




stop(
id: string
){

this.requireAgent(id);

this.context.agentRegistry.updateStatus(
id,
"stopped"
);

this.context.eventBus.emit({

id: crypto.randomUUID(),

type: "agent.stopped",

agentId: id,

timestamp: new Date(),

payload: {}

});

}




escalate(
id: string,
reason: string
){

this.requireAgent(id);

this.context.agentRegistry.escalate(
id
);

this.context.eventBus.emit({

id: crypto.randomUUID(),

type: "agent.escalated",

agentId: id,

timestamp: new Date(),

payload:{
reason
}

});

}



}
