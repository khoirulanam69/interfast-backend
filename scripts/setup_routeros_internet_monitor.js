#!/usr/bin/env node
const { RouterOSAPI } = require('/home/khoirulanam69/deploy/interfast-backend/node_modules/node-routeros');

const conn = new RouterOSAPI({
    host: '10.10.10.2',
    user: 'admin-server',
    password: 'Sakura1121',
    port: 8728,
    timeout: 20
});

async function run() {
    try {
        await conn.connect();

        //清理脚本和调度器旧的
        const delIds = [];
        const oldScript = (await conn.write('/system/script/print', ['?name=check_internet'])) || [];
        if (oldScript.length > 0) delIds.push({ '.id': oldScript[0]['.id'] });

        const oldSched = (await conn.write('/system/scheduler/print', ['?name=check_internet_sched'])) || [];
        if (oldSched.length > 0) delIds.push({ '.id': oldSched[0]['.id'] });

        if (delIds.length > 0) {
            await conn.write('/system/script/remove', delIds);
            await conn.write('/system/scheduler/remove', delIds);
            console.log('旧脚本和调度器已删除');
        }

        const SCRIPT_BODY = `/system script $ { 
  :local pongResult [/ping 8.8.8.8 count=3 interval=1s];
  :local isUp ([:len \$pongResult] > 0);
  :local lastChecked [/system scheduler get ? name=check_internet_sched comment=last_checked; 
  :if (\$lastChecked = "false") do={
    :set lastChecked "unknown"; 
  }
  :if (\$isUp = false) do={
    if (\$lastChecked != "down") do={
      /tool fetch url="https://api.telegram.org/bot${BOT_TOKEN}/sendMessage?chat_id=${CHAT_ID}&text=%F0%9F%9A%A8%20%C2%B7%20AKUN%20DOWN%20(PING%208.8.8.8)" mode=https keep-result=no;
      :set lastChecked "down";
    }
  } else={
    if (\$lastChecked != "up") do={
      /tool fetch url="https://api.telegram.org/bot${BOT_TOKEN}/sendMessage?chat_id=${CHAT_ID}&text=%E2%9C%94%20%C2%B7%20AKUN%20UP%20(PING%208.8.8.8)" mode=https keep-result=no;
      :set lastChecked "up";
    }
  }
  /system scheduler set check_internet_sched comment=$lastChecked; 
}`;

        console.log('添加脚本...');
        await conn.write('/system/script/add', [
            '=name=check_internet',
            '=source=' + SCRIPT_BODY,
            '=policy=read,write,policy,test'
        ]);

        console.log('添加调度器...');
        await conn.write('/system/scheduler/add', [
            '=name=check_internet_sched',
            '=interval=5m',
            '=on-event=/system/script/run check_internet',
            '=start-time=startup',
            '=policy=read,write,policy,test',
            '=comment=last_checked'
        ]);

        conn.close();
        console.log('完成');
    } catch (err) {
        console.error(err.message);
        process.exit(1);
    }
}
run();