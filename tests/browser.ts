import {existsSync} from 'node:fs';
import {chromium, type BrowserContext, type Locator} from '@playwright/test';

const browserCandidates=[
  process.env.NEXT_E2E_BROWSER,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  ...(process.platform==='win32'?[
    `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
  ]:[]),
  ...(process.platform==='darwin'?[
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ]:[]),
  chromium.executablePath(),
].filter((candidate):candidate is string=>Boolean(candidate));

export function launchBrowser(){
  const executablePath=browserCandidates.find(existsSync);
  if(!executablePath){
    throw new Error(
      'Aucun navigateur Chromium trouvé. Sur Arch : sudo pacman -S chromium. Sur Windows : installe Edge ou Chrome. '+
      'Sur macOS : installe Chrome, Chromium ou Edge dans /Applications. '+
      'Tu peux aussi définir NEXT_E2E_BROWSER vers un exécutable compatible.',
    );
  }
  return chromium.launch({executablePath,headless:true});
}

export function launchPersistentBrowser(userDataDir:string):Promise<BrowserContext>{
  const executablePath=browserCandidates.find(existsSync);
  if(!executablePath){
    throw new Error(
      'Aucun navigateur Chromium trouvé. Sur Arch : sudo pacman -S chromium. Sur Windows : installe Edge ou Chrome. '+
      'Sur macOS : installe Chrome, Chromium ou Edge dans /Applications. '+
      'Tu peux aussi définir NEXT_E2E_BROWSER vers un exécutable compatible.',
    );
  }
  return chromium.launchPersistentContext(userDataDir,{executablePath,headless:true});
}

// Contenu d'un éditeur CodeMirror (locator posé sur `.cm-content`) : les lignes sont toutes rendues pour les petits documents.
export function readCode(editor:Locator):Promise<string>{
  return editor.evaluate(element=>[...element.querySelectorAll('.cm-line')].map(line=>line.textContent??'').join('\n'));
}
