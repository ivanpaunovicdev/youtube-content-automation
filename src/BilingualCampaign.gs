/**
 * Bilingual campaign V2 - resumable promo updates for YouTube descriptions.
 * Requires the YouTube Data API v3 advanced service.
 *
 * Channel-specific values are read from Script Properties (see README).
 * Based on the production script, with reliability fixes described in
 * docs/TECHNICAL_NOTES.md.
 * Ambiguous descriptions are never auto-approved; they are marked for review.
 */
const HB2 = {
 get channelId(){return hb2Setting_('HB2_CHANNEL_ID');},
 get promoCode(){return hb2Setting_('HB2_PROMO_CODE');},
 get primaryLead(){return hb2Setting_('HB2_PRIMARY_LEAD');},
 get secondaryLead(){return hb2Setting_('HB2_SECONDARY_LEAD');},
 get storeUrl(){return hb2Setting_('HB2_STORE_URL');},
 get protectedPattern(){return hb2Setting_('HB2_PROTECTED_PATTERN');},
 // "sr" is the primary-language line, "en" the secondary-language line.
 get sr(){return '💸 '+HB2.primaryLead+' "'+HB2.promoCode+'" '+hb2Setting_('HB2_PRIMARY_TAIL');},
 get en(){return '💸 '+HB2.secondaryLead+' "'+HB2.promoCode+'" '+hb2Setting_('HB2_SECONDARY_TAIL');},
 get store(){return '👉 '+HB2.storeUrl+' 👈';},
 sep:'▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬',
 sheetKey:'HB2_BACKUP_SHEET_ID', cursorKey:'HB2_CURSOR',readyKey:'HB2_READY',
 failureKey:'HB2_FAILURES',
 maxUpdates:180,maxMs:200000,maxAttempts:3
};
/** Settings are read once per execution. A missing value stops the run. */
let hb2SettingsCache_=null;
function hb2Setting_(name){
  if(!hb2SettingsCache_)hb2SettingsCache_=PropertiesService.getScriptProperties().getProperties();
  const value=String(hb2SettingsCache_[name]||'').trim();
  if(!value)throw Error('Missing Script Property: '+name);
  return value;
}
function hb2Escape_(s){return s.replace(/[.*+?^${}()|[\]\\\/]/g,'\\$&');}
/** Matches a promo line that starts with one of the given lead-ins, for any quote style. */
function hb2PromoRegex_(leads){return new RegExp('^💸\\s*(?:'+leads.map(hb2Escape_).join('|')+')\\s*["“”]'+hb2Escape_(HB2.promoCode)+'["“”]','i');}
/** Store host without its last label, e.g. "store.example" for https://store.example.com/ */
function hb2StoreHost_(url=HB2.storeUrl){return url.replace(/^https?:\/\//i,'').split('/')[0].replace(/\.[^.]*$/,'');}
/** True for quota and rate-limit errors: they affect the whole run, not one video. */
function hb2IsQuotaError_(e){
  const reasons=((e&&e.details&&e.details.errors)||[]).map(x=>String((x&&x.reason)||''));
  return reasons.some(r=>/quotaExceeded|dailyLimitExceeded|rateLimitExceeded|requestsExceedRateLimit/i.test(r))
    ||/quota|rate.?limit|too many (?:times|requests)/i.test(String((e&&e.message)||e));
}
/** Logs a quota error that ends a function; the caller rethrows it. */
function hb2LogQuota_(e,stage){if(hb2IsQuotaError_(e))console.log('QUOTA STOP during '+stage+': '+e.message+'. Progress is unchanged.');}
/** Counts consecutive failed attempts on one video. Runs stop at a failure, so this adds one per run. */
function hb2CountFailure_(id){
  const p=PropertiesService.getScriptProperties(),last=JSON.parse(p.getProperty(HB2.failureKey)||'{}');
  const count=last.id===id?last.count+1:1;
  p.setProperty(HB2.failureKey,JSON.stringify({id,count}));
  return count;
}
function hb2Expected_(){return [HB2.sr,HB2.en,HB2.store,HB2.sep].join('\n');}
function hb2Channel_(){const r=YouTube.Channels.list('id,contentDetails',{mine:true});const c=(r.items||[])[0];if(!c||c.id!==HB2.channelId)throw Error('Wrong channel. STOP.');return c;}
function hb2Sheet_(){const id=PropertiesService.getScriptProperties().getProperty(HB2.sheetKey);if(!id)throw Error('Missing backup; run hb2Prepare.');return SpreadsheetApp.openById(id).getSheets()[0];}
function hb2PromoLine_(s){return hb2PromoRegex_([HB2.primaryLead,HB2.secondaryLead]).test(s.trim());}
function hb2StoreLine_(s,url=HB2.storeUrl){return new RegExp('^👉\\s*'+hb2Escape_(url.replace(/\/$/,''))+'\\/?\\s*👈\\s*$','i').test(s.trim());}
function hb2Evidence_(title,desc,visibility){
  if(visibility!=='unlisted')return false;
  return new RegExp(HB2.protectedPattern,'i').test(title+'\n'+desc);
}
/**
 * The promotion being replaced, from the optional HB2_PREVIOUS_* properties.
 * A property that is not set means that part did not change. Returns null if nothing changed.
 */
function hb2Previous_(){
  const old={};let changed=false;
  for(const name of ['PROMO_CODE','PRIMARY_LEAD','PRIMARY_TAIL','SECONDARY_LEAD','SECONDARY_TAIL','STORE_URL']){
    const now=hb2Setting_('HB2_'+name);
    old[name]=String(hb2SettingsCache_['HB2_PREVIOUS_'+name]||'').trim()||now;
    if(old[name]!==now)changed=true;
  }
  if(!changed)return null;
  return {code:old.PROMO_CODE,leads:[old.PRIMARY_LEAD,old.SECONDARY_LEAD],url:old.STORE_URL,
    sr:'💸 '+old.PRIMARY_LEAD+' "'+old.PROMO_CODE+'" '+old.PRIMARY_TAIL,
    en:'💸 '+old.SECONDARY_LEAD+' "'+old.PROMO_CODE+'" '+old.SECONDARY_TAIL};
}
/**
 * Finds complete previous blocks: consecutive lines with the exact promo text (both languages,
 * or the first one only), the store link and the separator. Returns [first, last] line indexes.
 */
function hb2FindPrevious_(lines,previous){
  const at=i=>(lines[i]||'').trim(),found=[];
  for(let i=0;i<lines.length;i++){
    if(at(i)!==previous.sr)continue;
    const link=at(i+1)===previous.en?i+2:i+1;
    if(hb2StoreLine_(at(link),previous.url)&&at(link+1)===HB2.sep){found.push([i,link+1]);i=link+1;}
  }
  return found;
}
/** True if a line mentions a promo code next to promo wording or the store name. */
function hb2MentionsPromo_(lines,previous){
  const mentions=(code,leads,url)=>{
    const c=new RegExp(hb2Escape_(code),'i');
    const context=new RegExp(['promo code','promo kod'].concat([...leads,hb2StoreHost_(url)].map(hb2Escape_)).join('|'),'i');
    return lines.some(x=>c.test(x)&&context.test(x));
  };
  return mentions(HB2.promoCode,[HB2.primaryLead,HB2.secondaryLead],HB2.storeUrl)
    ||!!previous&&mentions(previous.code,previous.leads,previous.url);
}
/** True if the lines still hold something shaped like a promo block that was not recognized. */
function hb2LooksLikeBlock_(lines,previous){
  const leads=[HB2.primaryLead,HB2.secondaryLead].concat(previous?previous.leads:[]);
  const opening=new RegExp('^💸\\s*(?:'+leads.map(hb2Escape_).join('|')+')\\s*["“”]','i');
  return lines.some((x,i)=>{
    const s=x.trim();
    if(opening.test(s))return true;
    if(previous&&previous.url!==HB2.storeUrl&&hb2StoreLine_(s,previous.url))return true;
    return /^💸.*["“”].+["“”]/.test(s)&&lines.slice(i+1,i+4).some(hb2LinkLine_);
  });
}
/** A link in the block's format, whatever its address. */
function hb2LinkLine_(s){return /^👉\s*https?:\/\/\S+\s*👈$/i.test(s.trim());}
/** null = manual review. Preserve every unrelated line, including sponsor placements. */
function hb2Transform_(original){
  const raw=String(original||''),expected=hb2Expected_(),previous=hb2Previous_();
  const done=raw===expected||raw.startsWith(expected+'\n');
  if(previous){
    // Replace one complete previous block and keep every other line exactly as it is.
    const all=(done?raw.slice(expected.length+1):raw).split('\n'),found=hb2FindPrevious_(all,previous);
    if(found.length>1)return null;
    if(found.length===1){
      const kept=all.filter((_,i)=>i<found[0][0]||i>found[0][1]);
      if(hb2LooksLikeBlock_(kept,previous)||hb2MentionsPromo_(kept,previous))return null;
      const text=kept.join('\n'),replaced=expected+(text?'\n'+text:'');
      return replaced.length>5000?null:replaced;
    }
    if(hb2LooksLikeBlock_(all,previous)&&(done||!all.some(hb2PromoLine_)))return null;
  }
  if(done)return raw;
  const src=raw.replace(/\r\n/g,'\n');
  if(src===hb2Expected_()||src.startsWith(hb2Expected_()+'\n'))return src;
  const lines=src.split('\n');
  const promoIdx=[];
  for(let i=0;i<lines.length;i++)if(hb2PromoLine_(lines[i]))promoIdx.push(i);
  // One existing primary-language promo is safe. Any other promo with this code needs review.
  if(promoIdx.length>2)return null;
  if(promoIdx.filter(i=>lines[i].trim()===HB2.sr).length>1 || promoIdx.filter(i=>lines[i].trim()===HB2.en).length>1)return null;
  if(promoIdx.length===2 && promoIdx[1]-promoIdx[0]>2)return null;
  if(promoIdx.length===2 && !promoIdx.some(i=>lines[i].trim()===HB2.sr))return null;
  if(promoIdx.length===1 && !hb2PromoRegex_([HB2.primaryLead]).test(lines[promoIdx[0]].trim()))return null;
  if(promoIdx.length===2 && !promoIdx.some(i=>new RegExp('^💸\\s*'+hb2Escape_(HB2.primaryLead),'i').test(lines[i].trim())))return null;
  // Remove only exact known SR/EN promo lines, their associated store URL and ONE divider.
  const remove=new Set();
  for(const i of promoIdx){
    if(lines[i].trim()!==HB2.sr && lines[i].trim()!==HB2.en)return null;
    remove.add(i);
    let j=i+1;
    while(j<lines.length && j<=i+4 && lines[j].trim()==='')j++;
    if(j<lines.length && hb2StoreLine_(lines[j])){
      remove.add(j);let k=j+1;
      while(k<lines.length&&k<=j+2&&lines[k].trim()==='')k++;
      if(k<lines.length&&lines[k].trim()===HB2.sep)remove.add(k);
    }
  }
  // Handle an old leading promo block without extra SR/EN lines.
  if(!promoIdx.length){
    if(hb2MentionsPromo_(lines,previous))return null;
  }
  // If store and divider follow SR/EN (with or without an intervening EN line), remove them once.
  if(promoIdx.length){
    const last=promoIdx[promoIdx.length-1];let j=last+1;
    while(j<lines.length&&j<=last+3&&lines[j].trim()==='')j++;
    if(j<lines.length&&hb2StoreLine_(lines[j])){
      remove.add(j);let k=j+1;
      while(k<lines.length&&k<=j+2&&lines[k].trim()==='')k++;
      if(k<lines.length&&lines[k].trim()===HB2.sep)remove.add(k);
    }
  }
  // A link in block format right after a removed promo line belongs to an unknown block.
  for(const i of promoIdx){
    let j=i+1;while(j<lines.length&&(remove.has(j)||lines[j].trim()===''))j++;
    if(j<lines.length&&j<=i+4&&!lines.slice(i+1,j).some(x=>hb2StoreLine_(x))&&hb2LinkLine_(lines[j]))return null;
  }
  if(hb2LooksLikeBlock_(lines.filter((_,i)=>!remove.has(i)),previous))return null;
  const rest=lines.filter((_,i)=>!remove.has(i)).join('\n').replace(/^\n+/,'').replace(/\n+$/,'');
  const desired=hb2Expected_()+(rest?'\n'+rest:'');
  if(desired.length>5000)return null;
  return desired;
}
function hb2Ids_(){
  const c=hb2Channel_(),ids=[],seen=new Set();let token;
  do{const q={playlistId:c.contentDetails.relatedPlaylists.uploads,maxResults:50};if(token)q.pageToken=token;
    const r=YouTube.PlaylistItems.list('contentDetails',q);
    (r.items||[]).forEach(x=>{const id=x.contentDetails&&x.contentDetails.videoId;if(id&&!seen.has(id)){seen.add(id);ids.push(id);}});
    token=r.nextPageToken;
  }while(token);
  return ids;
}
/**
 * Writes the backup with ID, title and description as plain text, then reads them back.
 * A row that still differs is written with a leading apostrophe, which Sheets treats as "text".
 * If even that is not exact, the row goes to REVIEW and is never updated automatically.
 */
function hb2WriteBackup_(sh,rows){
  sh.getRange(1,1,rows.length,3).setNumberFormat('@');
  sh.getRange(1,1,rows.length,6).setValues(rows);
  SpreadsheetApp.flush();
  const same=(saved,row)=>[0,1,2].every(c=>String(saved[c])===row[c]);
  const first=sh.getRange(1,1,rows.length,3).getValues();let inexact=0;
  rows.forEach((row,i)=>{
    if(same(first[i],row))return;
    const cells=sh.getRange(i+1,1,1,3);
    cells.setNumberFormat('General');
    cells.setValues([row.slice(0,3).map(x=>x?"'"+x:x)]);
    SpreadsheetApp.flush();
    if(same(cells.getValues()[0],row))return;
    inexact++;
    if(row[4]==='PENDING'){row[4]='REVIEW';sh.getRange(i+1,5).setValue('REVIEW');}
    console.log('WARNING '+row[0]+': the backup text is not exact.');
  });
  return inexact;
}
function hb2RowKey_(id,status,description){return [id,status,description].join('\n');}
/** Rows already recorded in the current sheet, so an unchanged result does not need a new one. */
function hb2KnownRows_(){
  if(!PropertiesService.getScriptProperties().getProperty(HB2.sheetKey))return new Set();
  try{return new Set(hb2Sheet_().getDataRange().getValues().slice(1).map(r=>hb2RowKey_(String(r[0]),String(r[4]),String(r[2]))));}
  catch(e){if(hb2IsQuotaError_(e))throw e;console.log('Current sheet not readable; a new one will be created: '+e.message);return new Set();}
}
/**
 * New scan; refuses to overwrite an unfinished campaign.
 * Creates a sheet only for new work: a video to update, or a case not yet recorded in the current sheet.
 * Videos marked ERROR stay ERROR until hb2RetryErrors is run or their description changes.
 */
function hb2Prepare(){
  const lock=LockService.getScriptLock();if(!lock.tryLock(1000))throw Error('Another run active.');
  try{
    const p=PropertiesService.getScriptProperties();if(p.getProperty(HB2.readyKey)==='true')throw Error('Existing batch active. Use hb2RepairExistingBackup instead.');
    const ids=hb2Ids_(),rows=[['Video ID','Title','Original description','Original visibility','Status','Processed at']];
    const known=hb2KnownRows_();let priv=0,ok=0,review=0,excluded=0,errors=0,fresh=0;
    const add=(id,t,d,vis,status)=>{
      if(status==='PENDING'&&known.has(hb2RowKey_(id,'ERROR',d))){status='ERROR';errors++;}
      if(status==='PENDING'||!known.has(hb2RowKey_(id,status,d)))fresh++;
      rows.push([id,t,d,vis,status,'']);
    };
    for(let i=0;i<ids.length;i+=50){const r=YouTube.Videos.list('snippet,status',{id:ids.slice(i,i+50).join(','),maxResults:50});
      (r.items||[]).forEach(v=>{const vis=v.status&&v.status.privacyStatus;if(vis==='private'){priv++;return;}if(vis!=='public'&&vis!=='unlisted')return;
        const d=v.snippet.description||'',t=v.snippet.title||'';
        if(hb2Evidence_(t,d,vis)){excluded++;add(v.id,t,d,vis,'EXCLUDED_EVIDENCE');return;}
        const next=hb2Transform_(d);if(next===d){ok++;return;}
        if(next===null){review++;add(v.id,t,d,vis,'REVIEW');return;}
        add(v.id,t,d,vis,'PENDING');
      });
    }
    const counts='REVIEW: '+review+'; EVIDENCE: '+excluded+'; ERROR: '+errors+'; ALREADY OK: '+ok+'; PRIVATE: '+priv;
    if(!fresh){console.log('NO NEW WORK. No sheet created; open cases are in the current sheet. '+counts);return;}
    const ss=SpreadsheetApp.create('Bilingual campaign backup V2 '+new Date().toISOString()),sh=ss.getSheets()[0];sh.setName('Original descriptions');
    const inexact=hb2WriteBackup_(sh,rows);sh.setFrozenRows(1);
    p.setProperty(HB2.sheetKey,ss.getId());p.deleteProperty(HB2.failureKey);p.setProperty(HB2.cursorKey,'0');p.setProperty(HB2.readyKey,'true');
    console.log('BACKUP: '+ss.getUrl()+'; PENDING: '+rows.filter(r=>r[4]==='PENDING').length+'; '+counts+(inexact?'; INEXACT BACKUP: '+inexact:''));
  }catch(e){hb2LogQuota_(e,'scan');throw e;}
  finally{lock.releaseLock();}
}
/** Fix existing backup in place, retaining all original descriptions. No YouTube changes. */
function hb2RepairExistingBackup(){
  const lock=LockService.getScriptLock();if(!lock.tryLock(1000))throw Error('Another run active.');
  try{
    const p=PropertiesService.getScriptProperties();const sh=hb2Sheet_(),rows=sh.getDataRange().getValues().slice(1),seen=new Set();
    let dup=0,excluded=0,review=0,pending=0;
    rows.forEach((r,i)=>{
      const id=String(r[0]||''),old=String(r[4]||'');if(!id)return;
      if(seen.has(id)){if(old!=='SKIP_DUPLICATE'){sh.getRange(i+2,5).setValue('SKIP_DUPLICATE');dup++;}return;}
      seen.add(id);
      if(['UPDATED','ALREADY_OK','SKIP_VISIBILITY','REVIEW_CHANGED'].includes(old))return;
      const d=String(r[2]||''),title=String(r[1]||''),vis=String(r[3]||'');
      let status;
      if(hb2Evidence_(title,d,vis)){status='EXCLUDED_EVIDENCE';excluded++;}
      else if(hb2Transform_(d)===null){status='REVIEW';review++;}
      else{status='PENDING';pending++;}
      if(old!==status)sh.getRange(i+2,5).setValue(status);
    });
    p.deleteProperty(HB2.failureKey);p.setProperty(HB2.cursorKey,'0');p.setProperty(HB2.readyKey,'true');
    console.log('REPAIRED: PENDING '+pending+'; REVIEW '+review+'; EVIDENCE EXCLUDED '+excluded+'; DUPLICATES SKIPPED '+dup);
    console.log('BACKUP PRESERVED. NO YOUTUBE CHANGES.');
  }finally{lock.releaseLock();}
}
/** Returns ERROR rows in the current sheet to PENDING. The next batch tries them again. No YouTube changes. */
function hb2RetryErrors(){
  const lock=LockService.getScriptLock();if(!lock.tryLock(1000))throw Error('Another run active.');
  try{
    const p=PropertiesService.getScriptProperties(),sh=hb2Sheet_(),rows=sh.getDataRange().getValues().slice(1);
    const found=rows.map((r,i)=>r[4]==='ERROR'?i:-1).filter(i=>i>=0);
    if(!found.length){console.log('No ERROR rows. Nothing changed.');return;}
    found.forEach(i=>sh.getRange(i+2,5).setValue('PENDING'));
    p.deleteProperty(HB2.failureKey);
    p.setProperty(HB2.cursorKey,String(Math.min(found[0],Number(p.getProperty(HB2.cursorKey)||0))));
    p.setProperty(HB2.readyKey,'true');
    console.log('ERROR rows returned to PENDING: '+found.length+'. The next batch retries them.');
  }finally{lock.releaseLock();}
}
/** Dry-run first 15 pending rows against current YouTube descriptions. No updates. */
function hb2DryRun(){
  hb2Channel_();const rows=hb2Sheet_().getDataRange().getValues().slice(1);let checked=0,valid=0,changed=0;
  for(const r of rows){if(r[4]!=='PENDING'||checked>=15)continue;checked++;
    const v=(YouTube.Videos.list('snippet,status',{id:String(r[0])}).items||[])[0];
    if(!v||!['public','unlisted'].includes(v.status.privacyStatus)){console.log(r[0]+': SKIP_VISIBILITY');continue;}
    if(hb2Evidence_(v.snippet.title,v.snippet.description,v.status.privacyStatus)){console.log(r[0]+': EXCLUDED_EVIDENCE');continue;}
    const current=v.snippet.description||'',desired=hb2Transform_(current);
    if(current!==String(r[2]||'')){changed++;console.log(r[0]+': CHANGED SINCE BACKUP');continue;}
    if(desired===null){console.log(r[0]+': REVIEW');continue;}
    valid++;console.log(r[0]+': SAFE; before '+current.length+' chars; after '+desired.length+' chars; top '+desired.split('\n').slice(0,4).join(' | '));
  }
  console.log('DRY RUN: '+valid+'/'+checked+' safe; '+changed+' changed since backup. NO YOUTUBE UPDATES.');
}
function hb2RunBatch(){
  const lock=LockService.getScriptLock();if(!lock.tryLock(1000)){console.log('Another process running');return;}
  try{
    hb2Channel_();const p=PropertiesService.getScriptProperties();if(p.getProperty(HB2.readyKey)!=='true'){console.log('No active batch');return;}
    const sh=hb2Sheet_(),rows=sh.getDataRange().getValues().slice(1),start=Date.now(),seen=new Set();
    let cursor=Number(p.getProperty(HB2.cursorKey)||0),updated=0,failing=p.getProperty(HB2.failureKey);
    // Fail here if a setting is missing or invalid, so it is never blamed on a video.
    hb2Expected_();hb2Evidence_('','','unlisted');
    // Avoid duplicate IDs even if old backup has duplicates.
    for(let i=0;i<cursor;i++)if(rows[i][0])seen.add(String(rows[i][0]));
    while(cursor<rows.length&&updated<HB2.maxUpdates&&Date.now()-start<HB2.maxMs){
      const r=rows[cursor],id=String(r[0]||''),status=String(r[4]||'');
      if(!id||seen.has(id)||status!=='PENDING'){cursor++;p.setProperty(HB2.cursorKey,String(cursor));continue;}
      seen.add(id);let saving=false;
      try{
        const v=(YouTube.Videos.list('snippet,status',{id}).items||[])[0];let result='';
        if(!v||!['public','unlisted'].includes(v.status.privacyStatus))result='SKIP_VISIBILITY';
        else if(hb2Evidence_(v.snippet.title,v.snippet.description,v.status.privacyStatus))result='EXCLUDED_EVIDENCE';
        else{
          const current=v.snippet.description||'',desired=hb2Transform_(current);
          // An earlier run may have updated YouTube but failed to save the status.
          if(current!==String(r[2]||''))result=current===hb2Transform_(String(r[2]||''))?'ALREADY_OK':'REVIEW_CHANGED';
          else if(desired===null)result='REVIEW';
          else if(desired===current)result='ALREADY_OK';
          else{
            const s=v.snippet,snippet={title:s.title,description:desired,categoryId:s.categoryId};
            ['tags','defaultLanguage','defaultAudioLanguage'].forEach(k=>{if(s[k]!==undefined)snippet[k]=s[k];});
            YouTube.Videos.update({id,snippet},'snippet');result='UPDATED';updated++;
          }
        }
        saving=true;
        sh.getRange(cursor+2,5,1,2).setValues([[result,new Date()]]);
        cursor++;p.setProperty(HB2.cursorKey,String(cursor));
        if(failing){p.deleteProperty(HB2.failureKey);failing=null;}
      }catch(e){
        if(hb2IsQuotaError_(e)){console.log('QUOTA STOP '+id+': '+e.message+'. The next run retries this row.');break;}
        console.log('STOP '+id+': '+e.message);
        if(saving)break; // The video was handled; only saving the progress failed.
        const attempt=hb2CountFailure_(id);
        if(attempt<HB2.maxAttempts){console.log('ATTEMPT '+attempt+'/'+HB2.maxAttempts+'. The next run retries this row.');break;}
        sh.getRange(cursor+2,5,1,2).setValues([['ERROR',new Date()]]);
        cursor++;p.setProperty(HB2.cursorKey,String(cursor));
        p.deleteProperty(HB2.failureKey);failing=null;
        console.log('ERROR '+id+' after '+attempt+' attempts; continuing. Run hb2RetryErrors to try it again.');
      }
    }
    console.log('UPDATED THIS RUN '+updated+'; CURSOR '+cursor+'/'+rows.length);
    if(cursor>=rows.length){p.setProperty(HB2.readyKey,'false');console.log('BATCH COMPLETE.');}
  }catch(e){hb2LogQuota_(e,'batch');throw e;}
  finally{lock.releaseLock();}
}
function hb2Daily(){const p=PropertiesService.getScriptProperties();if(p.getProperty(HB2.readyKey)!=='true')hb2Prepare();hb2RunBatch();}

function hb2InstallDaily() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (['autoUpdateMissing', 'hb2Daily'].includes(t.getHandlerFunction())) {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('hb2Daily')
    .timeBased()
    .everyDays(1)
    .atHour(10)
    .inTimezone('Europe/Belgrade')
    .create();

  console.log('Daily scheduled ~10:00 Europe/Belgrade.');
}

function hb2DisableDaily(){ScriptApp.getProjectTriggers().forEach(t=>{if(t.getHandlerFunction()==='hb2Daily')ScriptApp.deleteTrigger(t);});}
function hb2Status(){const p=PropertiesService.getScriptProperties();console.log('READY '+p.getProperty(HB2.readyKey)+' CURSOR '+p.getProperty(HB2.cursorKey));console.log('BACKUP ID '+p.getProperty(HB2.sheetKey));}
function hb2TestTransform(){
  const old=[HB2.sr,'👉'+HB2.storeUrl+' 👈',HB2.sep,'Moj opis'].join('\n'),wanted=[hb2Expected_(),'Moj opis'].join('\n');
  const cases=[
    [old,wanted], [wanted,wanted],['Obican opis',hb2Expected_()+'\nObican opis'],
    [['DONACIJE',HB2.sr,'👉'+HB2.storeUrl+' 👈',HB2.sep,'OSTALO'].join('\n'),[hb2Expected_(),'DONACIJE','OSTALO'].join('\n')],
    [['SPONZOR','link',HB2.sep,HB2.sr,'👉'+HB2.storeUrl+' 👈',HB2.sep,'OSTALO'].join('\n'),[hb2Expected_(),'SPONZOR','link',HB2.sep,'OSTALO'].join('\n')]
  ];
  cases.forEach((c,i)=>{const got=hb2Transform_(c[0]);if(got!==c[1])throw Error('TEST '+(i+1)+' FAILED\n'+got);});
  if(hb2Transform_(HB2.sr+'\n'+HB2.sr)!==null)throw Error('duplicate promo test failed');
  const previous=hb2Previous_();
  if(previous){
    const block=[previous.sr,previous.en,'👉 '+previous.url+' 👈',HB2.sep].join('\n');
    if(hb2Transform_(block+'\nMoj opis')!==wanted)throw Error('previous block replacement test failed');
    console.log('PREVIOUS BLOCK (will be removed):\n'+block);
  }else console.log('No previous promotion configured.');
  console.log('NEW BLOCK:\n'+hb2Expected_());
  console.log('6/6 TESTS PASS; NO YOUTUBE CHANGES.');
}
/** Controlled live test: updates exactly ONE pending video on YouTube and verifies it. */
function hb2UpdateOneTest(){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))throw Error('Another campaign run is active.');
  try{
    hb2Channel_();
    const p=PropertiesService.getScriptProperties();
    if(p.getProperty(HB2.readyKey)!=='true')throw Error('Campaign not ready.');
    const sh=hb2Sheet_();
    const rows=sh.getDataRange().getValues().slice(1);
    const seen=new Set();
    for(let i=0;i<rows.length;i++){
      const r=rows[i],id=String(r[0]||'');
      if(!id||seen.has(id))continue;
      seen.add(id);
      if(String(r[4])!=='PENDING')continue;
      const v=(YouTube.Videos.list('snippet,status',{id}).items||[])[0];
      if(!v||!v.snippet||!v.status)throw Error('Video missing: '+id);
      const vis=v.status.privacyStatus;
      if(vis!==String(r[3])||!['public','unlisted'].includes(vis))throw Error('Visibility changed for '+id);
      if(hb2Evidence_(v.snippet.title,v.snippet.description||'',vis))throw Error('Evidence video excluded: '+id);
      const original=String(r[2]||''),current=v.snippet.description||'';
      if(current!==original)throw Error('Description changed since backup: '+id);
      const desired=hb2Transform_(current);
      if(desired===null||desired===current)throw Error('Unsafe or already updated: '+id);
      if(Utilities.newBlob(desired).getBytes().length>5000)throw Error('Description exceeds 5000 bytes: '+id);
      const s=v.snippet;
      const snippet={title:s.title,description:desired,categoryId:s.categoryId};
      ['tags','defaultLanguage','defaultAudioLanguage'].forEach(k=>{if(s[k]!==undefined)snippet[k]=s[k];});
      YouTube.Videos.update({id,snippet},'snippet');
      sh.getRange(i+2,5,1,2).setValues([['UPDATED',new Date()]]);
      const check=(YouTube.Videos.list('snippet,status',{id}).items||[])[0];
      if(!check||check.snippet.description!==desired||check.status.privacyStatus!==vis){
        console.log('WARNING: post-update verification mismatch for '+id+'; inspect video manually.');
        return;
      }
      console.log('SUCCESS: exactly ONE video updated and verified: https://www.youtube.com/watch?v='+id);
      console.log('Visibility preserved: '+vis+'; original description backed up; remaining batch not started.');
      return;
    }
    console.log('No PENDING video found. Nothing changed.');
  }finally{lock.releaseLock();}
}
