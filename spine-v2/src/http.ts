export async function api<T>(path:string, body?:unknown, method=body===undefined?'GET':'POST'):Promise<T> {
  const response=await fetch('/api'+path,{method,credentials:'same-origin',headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)})
  const result=await response.json().catch(()=>({})) as T & {message?:string;error?:string}
  if (!response.ok) throw Object.assign(new Error(result.message??result.error??'请求失败，请重试'),{status:response.status})
  return result
}
export const message=(error:unknown)=>error instanceof Error ? error.message : '操作失败，请稍后重试'
