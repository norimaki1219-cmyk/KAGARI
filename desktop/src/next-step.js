// 「次にすること」を決める。AI の回答から、問い・お願いの文と、まだ済んでいないことの文を抜き出す。
// 機械的な見分け（文の終わり・決まった言い回し）だけで、AI は使わない。抜き出せなくても、状態から案内の1行は必ず出す。
const ASK=/(?:[？?]|(?:ください|下さい|お願いします|お願いいたします|でしょうか|ますか|ですか)[。]?)$/;
const PENDING=/(?:していません|していない|しておりません|できていません|できていない|未実施|未確認|未マージ|未対応|未着手|確かめていません|確かめていない|まだです|まだ[^。]*(?:ません|ない)|残っています|残っている|これからです)/;

// 回答を文に分ける。見出し・表・コードの囲みは読まない
export function sentences(text){
 const out=[];let fence=false;
 for(const raw of String(text||'').split(/\r?\n/)){
  const line=raw.trim();
  if(line.startsWith('```')){fence=!fence;continue}
  if(fence||!line||/^(?:#|\||>|固定ID[： :])/.test(line))continue;
  const plain=line.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|`/g,'').replace(/^(?:[-*・]|\d+[.)）])\s*/,'');
  for(const part of plain.match(/[^。！？?!]+[。！？?!]*/g)||[]){const v=part.trim();if(v)out.push(v)}
 }
 return out;
}

// 状態と回答から、案内の1行・抜き出した文・いちばんに押すボタンを返す
// primary：'latest'（最新の会話を開く）・'refresh'（経過を更新）・'reply'（返信を書く）・'check'（成果をチェックする）・'done'（完了にする）・''
export function nextStep({reply='',waiting=false,running=false,stopped=false,interrupted=false,verdict='',done=false,latest=true,max=3}={}){
 const none={asks:[],pending:[],more:0};
 if(!latest)return {...none,lead:'これは前の会話です。次にすることは、いちばん新しい会話で確かめます。',primary:'latest'};
 if(interrupted)return {...none,lead:'AI の作業が途中で止まりました。上の理由を確かめて、続きを返信で頼みます（利用上限のときは、時間をおいてから）。',primary:'reply'};
 if(waiting&&stopped)return {...none,lead:'回答を受け取る前に、AI の実行が止まりました。同じ依頼を、返信でもう一度送ります。',primary:'reply'};
 if(waiting&&running)return {...none,lead:'AI が作業中です。終わると、ここに結果と次にすることが出ます（自動で読み直します）。',primary:''};
 if(waiting)return {...none,lead:'AI の回答がまだ届いていません。作業が終わると、ここに結果と次にすることが出ます。',primary:'refresh'};
 const all=sentences(reply),askAll=all.filter(v=>ASK.test(v)),pendingAll=all.filter(v=>!ASK.test(v)&&PENDING.test(v));
 // 問いは回答の終わりに近いものを、済んでいないことは先に書かれたものを残す
 const asks=askAll.slice(-max),pending=pendingAll.slice(0,max),more=askAll.length-asks.length+pendingAll.length-pending.length;
 const found={asks,pending,more};
 if(asks.length)return {...found,lead:'AI が返事を待っています。下の問い・お願いに、返信で答えます。',primary:'reply'};
 if(verdict==='要修正')return {...found,lead:'要修正と判定済みです。修正点を返信で伝えます。',primary:'reply'};
 if(done)return {...found,lead:'このタスクは完了しています。続きがあれば返信で頼めます。',primary:''};
 if(verdict==='合格')return {...found,lead:pending.length?'合格と判定済みです。下の済んでいないことの続きを頼むなら返信、もう要らなければタスクを完了にします。':'合格と判定済みです。タスクを完了にします。',primary:pending.length?'reply':'done'};
 if(pending.length)return {...found,lead:'まだ済んでいないことがあります。続きを頼むなら返信、ここまででよければ成果をチェックします。',primary:'reply'};
 return {...found,lead:'成果をチェックして、よければタスクを完了にします。直してほしい所があれば返信で伝えます。',primary:'check'};
}
