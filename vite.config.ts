import { defineConfig } from 'vite';
const apiTarget=`http://127.0.0.1:${Number(process.env.FT_NEXT_PORT??process.env.NEXT_PORT??4318)}`;

export default defineConfig({
  build:{outDir:'dist',chunkSizeWarningLimit:600},
  server:{
    host:'127.0.0.1',
    proxy:{
      '/api':{
        target:apiTarget,
        changeOrigin:true,
        configure(proxy){
          proxy.on('proxyReq',(proxyReq,req)=>{
            const origin=req.headers.origin;
            if(origin&&origin===`http://${req.headers.host}`)proxyReq.setHeader('origin',apiTarget);
          });
        },
      },
    },
  },
});
