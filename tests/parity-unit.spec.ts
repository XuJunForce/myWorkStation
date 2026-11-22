import {test,expect} from '@playwright/test'
import {createServer,type ViteDevServer} from 'vite'
import {resolve} from 'node:path'
import {isLinkInput,containsUrl,normalizeLinkUrl} from '../web/src/linkRules'
// These modules include Vite raw assets and styles. Use the same transforms as
// the app instead of asking Node to interpret TSV/CSS as JavaScript.
let server:ViteDevServer,emoji:any,cover:any,trash:any,docs:any
test.beforeAll(async()=>{
 server=await createServer({configFile:false,root:resolve('web'),optimizeDeps:{noDiscovery:true,include:[],entries:[]},server:{middlewareMode:true,watch:null},appType:'custom'})
 ;[emoji,cover,trash,docs]=await Promise.all(['emoji.ts','DocumentCover.tsx','TrashView.tsx','DocLinks.tsx'].map(file=>server.ssrLoadModule('/src/'+file)))
})
test.afterAll(async()=>{await server?.close()})

test('source link validation and normalization retain bare addresses, email and existing schemes',()=>{
 for(const url of ['https://github.com','http://localhost:3000','github.com/rust-lang/rust','user@example.com','mailto:user@example.com','ftp://files.example.com'])expect(isLinkInput(url)).toBe(true)
 for(const url of ['not a link with spaces','plainword','','data:a@b.com'])expect(isLinkInput(url)).toBe(false)
 expect(containsUrl('Check https://example.com/demo right now')).toBe(true);expect(containsUrl('Just plain text')).toBe(false)
 expect(normalizeLinkUrl('github.com')).toBe('http://github.com');expect(normalizeLinkUrl('user@domain.com')).toBe('mailto:user@domain.com');expect(normalizeLinkUrl('https://quiet-md.com')).toBe('https://quiet-md.com')
})

test('source emoji TSV fields yield real characters in all seven categories',()=>{
 const all=emoji.getAllEmojis();expect(all.length).toBeGreaterThan(1500);expect(emoji.EMOJI_CATEGORIES).toEqual(['表情符号','动物','食物','活动','地点','物件','符号'])
 expect(all.find((e:any)=>e.enId==='grinning')).toMatchObject({ch:'😀',category:0,zhName:'嘿嘿'})
 for(const entries of emoji.getEmojisByCategory())expect(entries.length).toBeGreaterThan(20)
 expect(all.every((e:any)=>/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(e.ch))).toBe(true)
})

test('source emoji search requires word prefixes for every term, ranks exact IDs and limits results',()=>{
 expect(emoji.searchEmojis('grinning')[0].enId).toBe('grinning')
 expect(emoji.searchEmojis('笑').some((e:any)=>e.ch==='😄'||e.ch==='😀')).toBe(true)
 expect(emoji.searchEmojis('heart').length).toBeGreaterThan(0)
 expect(emoji.searchEmojis('heart, heart').map((e:any)=>e.enId)).toEqual(emoji.searchEmojis('heart').map((e:any)=>e.enId))
 expect(emoji.searchEmojis('heart missing-word-xyz')).toEqual([]);expect(emoji.searchEmojis('')).toEqual([])
 expect(emoji.searchEmojis('s').length).toBeLessThanOrEqual(90)
 for(let i=0;i<50;i++){const ch=emoji.pickRandomEmoji();expect(emoji.getAllEmojis().some((e:any)=>e.ch===ch)).toBe(true);expect(emoji.RANDOM_BLOCKLIST.has(ch)).toBe(false)}
})

test('source cover geometry covers the box and round trips drag ratios through clamped margins',()=>{
 expect(cover.COVER_GALLERY.reduce((sum:number,g:any)=>sum+g.files.length,0)).toBe(26)
 expect(cover.computeCoverGeometry(800,300,1600,600,0,0)).toEqual({renderedW:800,renderedH:300,marginL:0,marginT:0})
 const geo=cover.computeCoverGeometry(800,300,1600,1200,.1,.15);expect(geo).toEqual({renderedW:800,renderedH:600,marginL:0,marginT:-240})
 expect(cover.computeCoverRatio(800,300,geo.renderedW,geo.renderedH,geo.marginL,geo.marginT)).toEqual({x:0,y:.15})
 expect(cover.clampCoverMargin(150,-100)).toBe(0);expect(cover.clampCoverMargin(-150,-100)).toBe(-100)
})

test('source trash retention uses Unix seconds and remaining whole days with an expiry boundary',()=>{
 const now=2_000_000_000,day=86400
 expect(trash.formatRemainingTime(now,now)).toBe('30 天');expect(trash.formatRemainingTime(now-15*day,now)).toBe('15 天')
 expect(trash.formatRemainingTime(now-29.5*day,now)).toBe('即将彻底删除');expect(trash.formatRemainingTime(now-31*day,now)).toBe('即将彻底删除')
})

test('source trash locations use the live parent title and list only top deleted roots',()=>{
 const items=[{id:'f1',kind:'folder',title:'工作区',parent:'',deleted:false},{id:'f2',kind:'folder',title:'子项目',parent:'f1',deleted:false},{id:'d1',kind:'note',title:'笔记',parent:'f2',deleted:true}]
 expect(trash.getTrashLocation(items[0],items)).toBe('我的文档');expect(trash.getTrashLocation(items[2],items)).toBe('子项目')
 expect(trash.getTrashLocation(items[2],items.map(x=>({...x,deleted:true})))).toBe('我的文档')
 const deleted=[{...items[0],deleted:true,deletedRoot:'',deletedAt:20},{...items[2],parent:'f1',deleted:true,deletedRoot:'f1',deletedAt:20},{id:'d2',kind:'note',deleted:true,deletedRoot:'',deletedAt:10}]
 expect(trash.getTopLevelTrashEntries(deleted).map((x:any)=>x.id)).toEqual(['f1','d2'])
})

test('document reference extraction preserves surrounding text and incoming/outgoing relationships',()=>{
 const content=(id:string)=>({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'请参考 '},{type:'docLink',attrs:{docId:id,title:'目标标题'}},{type:'text',text:' 获取详情。'}]}]})
 const links=docs.extractDocLinksFromContent(content('docB'));expect(links).toHaveLength(1);expect(links[0]).toMatchObject({target:'docB',blockIndex:0});expect(links[0].segments.map((x:any)=>x.text).join('')).toBe('请参考 目标标题 获取详情。')
 const items=[{id:'docA',kind:'note',title:'A',content:content('docB')},{id:'docB',kind:'note',title:'B',content:content('docC')},{id:'docC',kind:'note',title:'C',content:{type:'doc',content:[]}}]
 const b=docs.computeDocRelations('docB',items[1].content,items);expect(b.outgoingRefs.map((x:any)=>x.id)).toEqual(['docC']);expect(b.backlinks.map((x:any)=>x.docId)).toEqual(['docA']);expect(b.backlinks[0].lines).toHaveLength(1)
 const c=docs.computeDocRelations('docC',items[2].content,items);expect(c.outgoingRefs).toEqual([]);expect(c.backlinks.map((x:any)=>x.docId)).toEqual(['docB'])
})
