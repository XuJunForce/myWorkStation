import { resolve } from 'node:path'
import { build, defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({root:'web',plugins:[react(),{
 name:'knowledge-composer',
 apply:'build',
 async writeBundle(options){
  // Open WebUI runs on another origin and loads this as a standalone classic script.
  await build({configFile:false,publicDir:false,build:{
   outDir:options.dir,emptyOutDir:false,
   lib:{entry:resolve('web/src/openwebuiArticleLinks.ts'),name:'KnowledgeComposer',formats:['iife'],fileName:()=> 'knowledge-composer.js'},
  }})
 },
}],server:{host:'127.0.0.1',port:5173,proxy:{'/api':'http://127.0.0.1:47821'}},build:{outDir:'../dist',emptyOutDir:true}})
