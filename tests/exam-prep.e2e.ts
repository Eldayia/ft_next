import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {launchBrowser} from './browser.js';
import {startTestServer} from './test-server.js';
import {examPrepAxes} from '../content/exam-prep-map.js';

const username='qa-exam-prep-'+randomUUID().slice(0,8);
let server:Awaited<ReturnType<typeof startTestServer>>|undefined;
let browser:Awaited<ReturnType<typeof launchBrowser>>|undefined;
const errors:string[]=[];

try {
  server=await startTestServer();
  browser=await launchBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(server.base);
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('button',{name:'Apprendre',exact:true}).click();
  await page.getByRole('button',{name:'Préparation C',exact:true}).click();

  const state=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  const axisCard=page.locator('.lesson-card').filter({hasText:'Voir les exercices →'}).first();
  const axisTitle=(await axisCard.locator('h2').textContent())?.trim();
  assert.ok(axisTitle,'Aucun axe de préparation C affiché');
  await axisCard.click();
  const exerciseList=page.getByRole('region',{name:`Exercices : ${axisTitle}`});
  await exerciseList.waitFor();

  const exerciseButton=exerciseList.getByRole('button').first();
  const chosenTitle=(await exerciseButton.locator('span').first().textContent())?.trim();
  assert.ok(chosenTitle,'L’axe sélectionné ne contient aucun exercice');
  const chosenExercise=state.catalog.find((exercise:any)=>exercise.title===chosenTitle);
  assert.ok(chosenExercise?.available,'L’exercice affiché n’existe pas dans le catalogue disponible');
  const axis=examPrepAxes.find(candidate=>candidate.title===axisTitle);
  assert.ok(axis,'L’axe affiché est absent de la cartographie');
  assert.ok(chosenExercise.skills.some((skill:string)=>axis.skillIds.includes(skill)),
    'L’exercice choisi ne partage aucune compétence avec l’axe sélectionné');
  await exerciseButton.click();

  await page.getByRole('heading',{name:chosenExercise.title,exact:true}).waitFor();
  await page.getByText(`${chosenExercise.category.toUpperCase()} / NIVEAU ${chosenExercise.difficulty}`,{exact:true}).waitFor();
  await page.getByText(chosenExercise.statement,{exact:true}).waitFor();
  await page.getByText(chosenExercise.prototype,{exact:true}).waitFor();
  await page.getByText(/^Fonctions autorisées\s*:/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('E2E exam-prep OK : axe sélectionné, exercice choisi et fiche ouverte.');
} finally {
  try {
    if(browser) await browser.close();
  } finally {
    if(server) await server.close();
  }
}
