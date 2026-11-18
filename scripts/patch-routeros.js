const fs=require('fs'), path=require('path');
function patch(){
  const ch=path.join(__dirname,'../node_modules/node-routeros/dist/Channel.js');
  const rc=path.join(__dirname,'../node_modules/node-routeros/dist/connector/Receiver.js');
  try{
    let t=fs.readFileSync(ch,'utf8');
    if(!t.includes("case '!empty':")){
      t=t.replace(
        "        switch (reply) {\n            case '!re':",
        "        switch (reply) {\n            case '!re':"
      );
      // Actually ensure full case exists
      if(!t.includes("case '!empty':")){
        t=t.replace(
          "            case '!re':\n                if (this.streaming)\n                    this.emit('stream', parsed);\n                break;",
          "            case '!re':\n                if (this.streaming)\n                    this.emit('stream', parsed);\n                break;\n            case '!empty':\n                // MikroTik returns !empty when a print query matches 0 items - treat as empty result\n                if (!this.trapped)\n                    this.emit('done', this.data);\n                this.close();\n                break;"
        );
        fs.writeFileSync(ch,t);
        console.log('patched Channel.js');
      }
    }
    let r=fs.readFileSync(rc,'utf8');
    if(r.includes("throw new RosException_1.RosException('UNREGISTEREDTAG')")){
      r=r.replace(
        "        else {\n            throw new RosException_1.RosException('UNREGISTEREDTAG');\n        }",
        "        else {\n            // Tag already closed (e.g. !empty followed by !done) - ignore gracefully\n            info('Ignoring packet for unregistered tag %s: %O', currentTag, this.currentPacket);\n        }"
      );
      fs.writeFileSync(rc,r);
      console.log('patched Receiver.js');
    }
  }catch(e){ console.error('patch failed',e.message); }
}
patch();
