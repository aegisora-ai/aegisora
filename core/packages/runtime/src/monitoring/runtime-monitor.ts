import type {
RuntimeEvent
} from "../events/event";


export class RuntimeMonitor {


private total=0;

private failures=0;

private last:RuntimeEvent|undefined;


constructor(
events: RuntimeEvent[]
){

for(const event of events){
this.record(event);
}

}


record(
event:RuntimeEvent
){

this.total++;

this.last=event;

if(event.type === "agent.failed"){
this.failures++;
}

}


check(
event:RuntimeEvent
){

return {

timestamp:event.timestamp,

type:event.type

};

}


getMetrics(){

return {

total:
this.total,

last:
this.last,

failures:
this.failures

};

}

}
