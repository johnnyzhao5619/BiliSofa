import {publicArtwork} from './public-artwork.ts';
import {line,seconds,wholeRows} from './list-rows.ts';
import {DomainError,record} from '../../contracts/src/index.ts';
import {parseRecommendationCard,RecommendationReadError,type RecommendationBatch,type RecommendationCard,type RecommendationPage} from '../../contracts/src/recommendations.ts';
/** Source-only fields never reach UI; ignores advertisements/non-VOD cards. */
export function parseRecommendationBody(raw:string,uid:string):RecommendationBatch{
 if(new TextEncoder().encode(raw).length>524288)throw new DomainError('invalid');let value:unknown;try{value=JSON.parse(raw);}catch{throw new DomainError('invalid');}const root=record(value);if(!Number.isSafeInteger(root.code))throw new DomainError('invalid');if(root.code!==0)throw new RecommendationReadError(`recommend.api_${root.code}`,root.code===-101?'login':'network');const data=record(root.data);
 const sourceUid=typeof data.mid==='number'&&Number.isSafeInteger(data.mid)?String(data.mid):data.mid;
 if(sourceUid===undefined||sourceUid===0||sourceUid==='0')throw new RecommendationReadError('recommend.account_unconfirmed','permission');if(sourceUid!==uid)throw new DomainError('login');
 if(!Array.isArray(data.item)||data.item.length>50)throw new DomainError('invalid');const items:RecommendationCard[]=[],seen=new Set<string>(),shown:string[]=[];let omitted=0,skipped=0;
 // ADR-111: one malformed or repeated video card is skipped and counted; a duration over 24 h shows as unknown (0).
 for(const entry of data.item){
  if(entry===null||typeof entry!=='object'||Array.isArray(entry)){skipped++;continue;}const row=entry as Record<string,unknown>;
  if(['av','ad','ogv_season','live'].includes(String(row.goto))){const id=typeof row.id==='number'&&Number.isSafeInteger(row.id)?String(row.id):row.id;if(typeof id==='string'&&/^[1-9][0-9]{0,19}$/.test(id))shown.push(`${row.goto}_${id}`);}
  if(row.goto!=='av'){omitted++;continue;}
  let card:RecommendationCard;try{const owner=record(row.owner),reason=row.rcmd_reason!==null&&typeof row.rcmd_reason==='object'?row.rcmd_reason as Record<string,unknown>:{};const cover=publicArtwork(row.pic);card=parseRecommendationCard({bvid:row.bvid,title:line(row.title,120),author:line(owner.name,80),durationSeconds:seconds(row.duration),reason:line(reason.content,120),...(cover?{cover}:{})});}catch(error){if(!(error instanceof DomainError))throw error;skipped++;continue;}
  if(seen.has(card.bvid)){skipped++;continue;}seen.add(card.bvid);items.push(card);
 }
 // Every row rejected (none was an ad or other non-video card): the response format changed.
 if(skipped&&!items.length&&!omitted)throw new DomainError('invalid');
 return {items,shown:shown.join(','),sourceCount:data.item.length,omitted,...(skipped?{skipped}:{})};
}
/** Bounded page window; previous pages are source snapshots, never refetched. */
export class RecommendationWindow{
 private pages:RecommendationCard[][]=[];private waiting:RecommendationCard[]=[];private first=1;private end=false;private omitted=0;
 get nextPage():number{return this.first+this.pages.length;}
 has(page:number):boolean{return page>=this.first&&page<this.nextPage;}
 append(batch:RecommendationBatch):void{
  const seen=new Set([...this.pages.flat(),...this.waiting].map(c=>c.bvid)),novel=batch.items.filter(c=>!seen.has(c.bvid));
  if(!novel.length&&batch.sourceCount>0)throw new RecommendationReadError(batch.items.length?'recommend.repeated_batch':'recommend.no_video','invalid');
  this.omitted=batch.omitted;this.end=batch.sourceCount===0;
  const {rows,waiting}=wholeRows(this.waiting,novel,this.end);this.pages.push(...rows);this.waiting=waiting;
  while(this.pages.length>32){this.pages.shift();this.first++;}
 }
 page(page:number):RecommendationPage{if(!this.has(page)&&!(this.end&&page===this.nextPage))throw new DomainError('invalid');return {page,firstPage:this.first,items:(this.pages[page-this.first]??[]).map(c=>({...c})),noMore:this.end&&page>=this.nextPage-1,omitted:this.omitted};}
 clear():void{this.pages=[];this.waiting=[];this.first=1;this.end=false;this.omitted=0;}
}
