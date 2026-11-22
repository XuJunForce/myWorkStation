const key='mws-visits'
export function documentVisits():Record<string,string>{
 try{return JSON.parse(localStorage.getItem(key)||'{}')||{}}catch{return {}}
}
export function recordDocumentVisit(id:string){
 try{localStorage.setItem(key,JSON.stringify({...documentVisits(),[id]:new Date().toISOString()}))}catch{}
}
