import {
RuntimeEvent
} from "../events/event";

import {
assertRetentionLimit
} from "../context/retention";


export class EventStore {

private events: RuntimeEvent[] = [];

private maxEvents: number | undefined;


/** Keeps only the newest events. Undefined removes the limit. */
setMaxEvents(
maxEvents: number | undefined
){
assertRetentionLimit("maxEvents", maxEvents);
this.maxEvents=maxEvents;
this.trim();
}


hasLimit(): boolean {
return this.maxEvents !== undefined;
}


private trim(){
while(
this.maxEvents !== undefined &&
this.events.length > this.maxEvents
){
this.events.shift();
}
}


append(
event: RuntimeEvent
){
this.events.push(event);
this.trim();
}


getAll(): RuntimeEvent[] {
return [
...this.events
];
}


getByAgent(
agentId:string
): RuntimeEvent[] {

return this.events.filter(
event=>event.agentId===agentId
);

}


getByType(
type:string
): RuntimeEvent[] {

return this.events.filter(
event=>event.type===type
);

}


clear(){
this.events=[];
}

}
