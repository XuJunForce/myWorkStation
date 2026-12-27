import { rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build, defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Rollup writes files concurrently. Expose the new page only after its
// chunks and the standalone builds are all on disk.
function publishEntryLast(): Plugin {
 const pending = `.index-${process.pid}.html`
 return {
  name:'publish-workstation-entry',
  apply:'build',
  generateBundle:{order:'post',handler(_,bundle,write){
   if(write && bundle['index.html']) bundle['index.html'].fileName=pending
  }},
  writeBundle:{order:'post',sequential:true,async handler({dir},bundle){
   const entry=bundle['index.html']
   if(!dir || entry?.fileName!==pending)return
   await rename(resolve(dir,pending),resolve(dir,'index.html'))
   entry.fileName='index.html'
  }},
 }
}

export default defineConfig({root:'web',plugins:[react(),publishEntryLast(),{
 name:'knowledge-composer',
 apply:'build',
 async writeBundle(options){
  await build({configFile:false,publicDir:false,esbuild:{jsx:'automatic'},define:{'process.env.NODE_ENV':JSON.stringify('production')},build:{
   outDir:options.dir,emptyOutDir:false,
   lib:{entry:resolve('web/src/CollabPortal.tsx'),name:'WorkspacePortal',formats:['iife'],fileName:()=> 'portal.js',cssFileName:'portal'},
  }})
  // Open WebUI runs on another origin and loads this as a standalone classic script.
  await build({configFile:false,publicDir:false,build:{
   outDir:options.dir,emptyOutDir:false,
   lib:{entry:resolve('web/src/openwebuiArticleLinks.ts'),name:'KnowledgeComposer',formats:['iife'],fileName:()=> 'knowledge-composer.js'},
  }})
 },
}],server:{host:'127.0.0.1',port:5173,proxy:{'/api':{target:'http://127.0.0.1:47821',ws:true},'/agec-bots':'http://127.0.0.1:47821'}},build:{
 // An open document may request its first lazy chunk after the next build.
 // Keep its original hashed modules together, including the shared entry.
 outDir:'../dist',emptyOutDir:false,
 // Fonts must stay on the workspace origin under its content security policy.
 assetsInlineLimit(file){if(/\.(woff2?|ttf|otf)$/i.test(file))return false},
}})
