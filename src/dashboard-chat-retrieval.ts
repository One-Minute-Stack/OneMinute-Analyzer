import {withFeatureKnowledge} from './knowledge/feature-service.js';
import {taskContext} from './knowledge/task-context.js';
import {openProjectIndex} from './project-engine/service.js';

/** Reuse oma_context's retriever locally; the chat model never gets tools. */
export async function retrieveChatEvidence(root:string,query:string,paths:string[],snapshotId?:number){
 const options={query:query.slice(0,500),paths:[...new Set(paths)],snapshotId,maxBytes:18000};
 return withFeatureKnowledge(root,false,async service=>{
  const semantic=await service.context({...options,maxBytes:2048});
  let index:Awaited<ReturnType<typeof openProjectIndex>>|undefined;
  try{
   if(snapshotId===undefined)index=await openProjectIndex(root);
   const committed=index?.index.committed();
   const loaded=index?(committed??await index.index.refresh()):undefined;
   const result=await taskContext(root,semantic,options,service.journal,loaded?.navigator);
   return result.sources.map((source:any)=>({
    implementationEvidence:{file:source.file,startLine:source.startLine,endLine:source.endLine,text:source.text,
     freshness:source.freshness,fileHash:source.fileHash,scope:source.scope,complete:source.complete,basis:source.basis,
     qualification:snapshotId===undefined?'Current project source; may differ from the selected captured change.':'Source from the selected captured snapshot.'},
   }));
  }finally{index?.close();}
 });
}
