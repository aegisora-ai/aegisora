import {
MemoryStore
} from "./memory-store";

import {
MemoryEntry
} from "./memory-entry";

import {
safeStringify
} from "./safe-stringify";

export class AgentMemory {

constructor(

private store=
new MemoryStore()

){}

private createEntry(
id:string,
agentId:string,
content:unknown
):MemoryEntry{

return {

id,

agentId,

content:
typeof content==="string"
?content
:safeStringify(content),

createdAt:
new Date()

};

}

remember(
agentId:string,
content:unknown
){

const entry=this.createEntry(
crypto.randomUUID(),
agentId,
content
);

this.store.add(
entry
);

return entry;

}

set(
id:string,
content:unknown
){

const entry=this.createEntry(
id,
"default",
content
);

return this.store.add(
entry
);

}

get(
id:string
){

return this.store.list()
.find(
m=>m.id===id
);

}

recall(
agentId:string
){

return this.store.findByAgent(
agentId
);

}

clear(
agentId:string
){

this.recall(agentId)
.forEach(
m=>this.store.remove(m.id)
);

}

list(){

return this.store.list();

}

}
