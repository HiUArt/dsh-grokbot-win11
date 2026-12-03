import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir,stat,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createArtifactSnapshot} from './delivery-core.mjs'
const run=promisify(execFile)
let capturing=false

const PS_EXE=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')

/** Windows 截屏 PowerShell 脚本：screen=全屏，region=半透明遮罩框选后截取。 */
function windowsCaptureScript(path,mode,delay){
 const psPath=String(path).replace(/'/g,"''")
 const sleepMs=Math.max(0,Number(delay)||0)*1000
 const screenMode=mode==='screen'?'$true':'$false'
 return [
  "Add-Type -AssemblyName System.Windows.Forms",
  "Add-Type -AssemblyName System.Drawing",
  `Start-Sleep -Milliseconds ${sleepMs}`,
  `$out = '${psPath}'`,
  '$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen',
  `if (${screenMode}) {`,
  '  $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)',
  '  $g = [System.Drawing.Graphics]::FromImage($bmp)',
  '  $g.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bmp.Size)',
  '  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)',
  '  $g.Dispose(); $bmp.Dispose(); exit 0',
  '}',
  '$form = New-Object System.Windows.Forms.Form',
  "$form.FormBorderStyle = 'None'",
  "$form.StartPosition = 'Manual'",
  '$form.Location = New-Object System.Drawing.Point($bounds.X, $bounds.Y)',
  '$form.Size = New-Object System.Drawing.Size($bounds.Width, $bounds.Height)',
  '$form.BackColor = [System.Drawing.Color]::Black',
  '$form.Opacity = 0.35',
  '$form.TopMost = $true',
  '$form.KeyPreview = $true',
  '$form.Cursor = [System.Windows.Forms.Cursors]::Cross',
  '$form.Add_MouseDown({ param($s,$e) $script:capStart = $e.Location })',
  '$form.Add_MouseUp({ param($s,$e)',
  '  if ($script:capStart -ne $null) {',
  '    $x=[Math]::Min($script:capStart.X,$e.X); $y=[Math]::Min($script:capStart.Y,$e.Y)',
  '    $w=[Math]::Abs($e.X-$script:capStart.X); $h=[Math]::Abs($e.Y-$script:capStart.Y)',
  '    if ($w -gt 0 -and $h -gt 0) { $script:capRect = New-Object System.Drawing.Rectangle($x,$y,$w,$h) }',
  '  }',
  '  $form.Close()',
  '})',
  '$form.Add_KeyDown({ param($s,$e) if ($e.KeyCode -eq [System.Windows.Forms.Keys]::Escape) { $form.Close() } })',
  '[System.Windows.Forms.Application]::Run($form)',
  'if ($script:capRect -eq $null) { exit 2 }',
  '$r = $script:capRect',
  '$bmp = New-Object System.Drawing.Bitmap($r.Width, $r.Height)',
  '$g = [System.Drawing.Graphics]::FromImage($bmp)',
  '$g.CopyFromScreen(($bounds.X+$r.X),($bounds.Y+$r.Y),0,0,$bmp.Size)',
  '$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)',
  '$g.Dispose(); $bmp.Dispose(); exit 0',
 ].join('\n')
}

export async function captureScreenshot(stateDir,conversationId,{platform=process.platform,execute=run,mode='region',delay=0,signal}={}) {
 if(![0,5,10].includes(delay))throw Error('截图延时无效')
 if(!['region','screen'].includes(mode))throw Error('截图范围无效')
 if(platform!=='darwin'&&platform!=='win32')throw Error('此设备暂不支持内置截图，请使用系统截图。')
 if(capturing)throw Error('已有截图正在选择，请先完成或按 Esc 取消。')
 capturing=true
 const root=join(stateDir,'workspace','screenshots'),path=join(root,`${randomUUID()}.png`)
 try {
  await mkdir(root,{recursive:true})
  if(platform==='win32'){
   // Windows 上向 powershell.exe -Command 传字符串时，命令行解析会剥离其中的引号，
   // 导致脚本内 $out = '...' 变成裸路径而赋值失败。用 -EncodedCommand (UTF-16LE + base64)
   // 原样传递脚本，彻底绕开引号解析。
   const script=windowsCaptureScript(path,mode,delay)
   const encoded=Buffer.from(script,'utf16le').toString('base64')
   try {await execute(PS_EXE,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',encoded],{timeout:120000,signal,windowsHide:true})}
   catch {if(signal?.aborted)return {cancelled:true};throw Error('截图未完成。可以重试；若系统拒绝，请在 Windows 隐私设置中允许应用访问屏幕。')}
  }else{
   try {await execute('/usr/sbin/screencapture',[...(mode==='screen'?['-m']:['-i']),'-x',...(delay?['-T',String(delay)]:[]),path],{timeout:120000,signal})}
   catch {if(signal?.aborted)return {cancelled:true};throw Error('截图未完成。可以重试；若系统拒绝，请在系统设置中允许 DSH Desktop 录制屏幕。')}
  }
  if(!await stat(path).catch(()=>null))return {cancelled:true}
  const {meta}=await createArtifactSnapshot({artifactsRoot:join(stateDir,'artifacts'),sourceReal:path,workspaceRoot:root,extra:{conversationId,kind:'user-screenshot'}})
  return {id:meta.id,url:`/api/plugins/grokbot/artifacts/${meta.id}`}
 }finally{capturing=false;await rm(path,{force:true}).catch(()=>{})}
}

export async function importScreenshot(stateDir,conversationId,image) {
 if(typeof image!=='string'||image.length>18*1024*1024||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))throw Error('请粘贴 PNG 截图（不超过 12 MB）')
 const bytes=Buffer.from(image.slice(image.indexOf(',')+1),'base64')
 if(bytes.length<24||bytes.length>12*1024*1024||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes.toString('ascii',12,16)!=='IHDR'||!bytes.readUInt32BE(16)||!bytes.readUInt32BE(20))throw Error('截图图片无效或过大')
 const root=join(stateDir,'workspace','screenshots'),path=join(root,`${randomUUID()}.png`)
 await mkdir(root,{recursive:true})
 try {await writeFile(path,bytes);const {meta}=await createArtifactSnapshot({artifactsRoot:join(stateDir,'artifacts'),sourceReal:path,workspaceRoot:root,extra:{conversationId,kind:'user-screenshot'}});return {id:meta.id,url:`/api/plugins/grokbot/artifacts/${meta.id}`}}
 finally{await rm(path,{force:true}).catch(()=>{})}
}
