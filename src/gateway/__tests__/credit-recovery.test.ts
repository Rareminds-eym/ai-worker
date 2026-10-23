import {describe,it,expect} from 'vitest';
import {fakeStores,fakeCredit} from '../../../tests/fakes.js';
import {finalizeExecution,createMeter} from '../finalizeExecution.js';
import {handleUsageBatch} from '../../observability/usageConsumer.js';

describe('root credit finish recovery',()=>{
  it('does not wait on foreground SSO once a durable finish intent is queued',async()=>{
    const stores=fakeStores();await stores.exec.createExecution('root',1);let direct=0;const sent:number[]=[];
    await finalizeExecution({execStore:stores.exec,budgetStore:stores.budget,nowMs:()=>2,
      sendUsage:async message=>{sent.push(message.outboxId);},creditFinisher:{finish:async()=>{direct++;return {ok:true};}}},'root',{
      state:'completed',usage:createMeter(),requestId:'request',traceId:'trace',creditOperationRecordId:'operation',
    });
    expect(direct).toBe(0);expect(sent).toHaveLength(2);
    const credit=fakeCredit();
    await handleUsageBatch({execStore:stores.exec,nowMs:()=>3,credit:{sso:credit,ai:{} as never}},sent.map(outboxId=>({body:{outboxId,executionId:'root'},ack:()=>{}})));
    expect(credit.calls.finish).toBe(1);
  });
  it('recovers a zero-invocation clarification after foreground finish failure without inference',async()=>{
    const stores=fakeStores();await stores.exec.createExecution('root',1);
    await finalizeExecution({execStore:stores.exec,budgetStore:stores.budget,nowMs:()=>2,
      creditFinisher:{finish:async()=>{throw new Error('SSO unavailable');}}},'root',{
      state:'completed',usage:createMeter(),requestId:'request',traceId:'trace',creditOperationRecordId:'operation',
    });
    expect((await stores.exec.getExecution('root'))?.state).toBe('completed');
    const rows=await stores.exec.listUndelivered(10);
    const pending=[];
    for(const row of rows)if(JSON.parse((await stores.exec.getOutbox(row.id))!.event).kind==='credit-finish')pending.push(row);
    expect(pending).toHaveLength(1);
    const credit=fakeCredit();let ack=0;
    const deps={execStore:stores.exec,nowMs:()=>3,credit:{sso:credit,ai:{} as never}};
    const body={outboxId:pending[0]!.id,executionId:'root'};
    await handleUsageBatch(deps,[{body,ack:()=>{ack++;}}]);
    await handleUsageBatch(deps,[{body,ack:()=>{ack++;}}]);
    expect(credit.calls.finish).toBe(1);expect(ack).toBe(2);
  });

  it('retains a typed pending finish and uses the actual cancelled root state on retry',async()=>{
    const stores=fakeStores();await stores.exec.createExecution('root',1);
    const id=await stores.exec.outboxAppendOnce('root','credit-finish:root',JSON.stringify({kind:'credit-finish',executionId:'root',operationRecordId:'operation'}));
    await stores.exec.transitionTerminal('root','cancelled',null,2);
    let retried=0;const states:string[]=[];const credit=fakeCredit();
    credit.finishCareerOperation=async input=>{states.push(input.state);return {ok:false,error:'PENDING_COST'};};
    await handleUsageBatch({execStore:stores.exec,nowMs:()=>3,credit:{sso:credit,ai:{} as never}},[
      {body:{outboxId:id,executionId:'root'},ack:()=>{throw new Error('must not acknowledge');},retry:()=>{retried++;}},
    ]);
    expect(states).toEqual(['cancelled']);expect(retried).toBe(1);expect((await stores.exec.getOutbox(id))?.delivered).toBe(0);
  });
});
