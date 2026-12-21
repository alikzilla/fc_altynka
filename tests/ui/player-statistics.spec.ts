import { expect,test,type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';

const community={id:1,title:'FC Altynka'};
const rating={value:2.9,initial:2.9,selfAssessment:{teamwork:3,dribbling:3,technique:3,shooting:3,stamina:3,physical:3,passing:3,defending:3},matchesCount:0};
const statistics={awards:{mvp:0,forward:0,midfielder:0,defender:0,goalkeeper:0},mvps:0,positionAwards:0,meetings:1,games:3,goals:3,assists:0,wins:1,draws:1,losses:1,winPercentage:33,bestGoalsInMeeting:3,hatTricks:1};
const base={userId:1,displayName:'Алихан',playingPosition:'universal',dominantFoot:'both',rating,role:'admin',telegramUsername:'alikhan',pinnedAchievement:'scorer' as string|null,statistics,history:[],gameHistory:[
  {eventId:9,date:'2026-11-06',place:'Школа Аксай',community,colors:['red','blue','yellow'],games:3,goals:3,wins:1,draws:1,losses:1,score:null,results:[
    {id:'g1',sequence:1,pair:[0,1],score:[2,1],goals:2,outcome:'win'},
    {id:'g2',sequence:2,pair:[0,2],score:[1,1],goals:1,outcome:'draw'},
    {id:'g4',sequence:4,pair:[0,1],score:[0,2],goals:0,outcome:'loss'},
  ]},
  ...[30,23,16].map(day=>({eventId:day,date:`2026-10-${day}`,place:null,community,colors:['red','blue','yellow'],games:1,goals:0,wins:0,draws:1,losses:0,score:null,results:[
    {id:`d${day}`,sequence:1,pair:[0,1],score:[0,0],goals:0,outcome:'draw'}]})),
]};
async function mock(page:Page,theme:string,pinned:string|null='scorer'){
  await page.route('https://telegram.org/**',route=>route.fulfill({body:''}));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(route.request().method()!=='GET')return route.fulfill({json:{}});
    const profile={...base,pinnedAchievement:pinned};
    const body=path==='/api/me'?{...profile,profileCompleted:true,kaspiPhone:null,theme,communities:[{...community,role:'admin'}],telegram:{firstName:'Алихан',lastName:'Нуспеков',username:'alikhan',photoUrl:null}}
      :path==='/api/notifications'?{tasks:[]}:path==='/api/players'?{groups:[{community,role:'admin',players:[profile]}]}:path==='/api/members'?[]:profile;
    return route.fulfill({json:body});
  });
}
for(const theme of ['dark','light'])for(const width of [320,390])test(`complete sports profile ${theme} ${width}`,async({page})=>{
  await page.setViewportSize({width,height:844});await mock(page,theme);await page.goto('/profile');
  const card=page.getByRole('region',{name:'Профиль игрока'});
  await expect(card.locator('.player-statistics dd').first()).toHaveText('3');
  await expect(card.locator('.player-statistics dt')).toHaveText(['Голы','Ассисты','Игры','Побед','Нога']);
  await expect(card.getByRole('img',{name:'Администратор'})).toHaveClass(/player-role/);
  const edit=card.getByRole('link',{name:'Изменить позицию и рабочую ногу'});await expect(edit).toBeVisible();
  const [line,link]=await Promise.all([card.locator('.player-position-line').boundingBox(),edit.boundingBox()]);
  expect(link!.x).toBeGreaterThan(line!.x+line!.width);expect(Math.abs((link!.y+link!.height/2)-(line!.y+line!.height/2))).toBeLessThan(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const achievements=page.getByRole('region',{name:'Достижения'});
  await expect(achievements).toContainText('Бомбардир');
  await expect(achievements).toContainText('Дерево · 3 гола');
  const meetings=page.getByRole('region',{name:'Сыгранные матчи'});
  await expect(meetings.locator('.player-meeting-row')).toHaveCount(3);
  await expect(meetings.locator('.player-meeting-row').first()).toContainText('пятница, 6 ноября');
  await page.screenshot({path:`artifacts/player-stats-preview/implemented-${theme}-${width}.png`,fullPage:true});
  await card.getByRole('button',{name:/Рейтинг 2,9 из 10/}).click();
  await expect(page.getByRole('dialog',{name:'Шкала рейтинга'})).toBeVisible();
  await expect(page.locator('.rating-legend .rating-emblem')).toHaveCount(5);
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await meetings.locator('.player-meeting-row').first().click();
  await expect(page.locator('.player-short-game')).toHaveCount(3);
  await expect(page.locator('.player-short-game').first()).toContainText('0:2');
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Все сыгранные матчи'}).click();
  await expect(page.getByRole('dialog',{name:'Сыгранные матчи'}).locator('.player-meeting-row')).toHaveCount(4);
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  if(width===390){const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(result.violations).toEqual([]);}
  await page.getByRole('button',{name:'Все достижения'}).click();
  const list=page.getByRole('dialog',{name:'Достижения'});
  await expect(list).toContainText('Уровней открыто:');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(width===390){const result=await new AxeBuilder({page}).include('dialog').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(result.violations).toEqual([]);}
  await list.getByRole('button',{name:/Бомбардир/}).click();
  const ladder=page.getByRole('dialog',{name:'Бомбардир'});
  await expect(ladder.locator('.achievement-ladder li')).toHaveCount(7);
  if(width===390){const result=await new AxeBuilder({page}).include('dialog').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(result.violations).toEqual([]);}
  await ladder.getByRole('button',{name:'Закрыть',exact:true}).click();
  await list.getByRole('button',{name:'Закрыть',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('pinning from the ladder sends the achievement id',async({page})=>{
  await page.setViewportSize({width:390,height:844});await mock(page,'dark');
  const sent=page.waitForRequest(request=>request.method()==='PATCH'&&new URL(request.url()).pathname==='/api/me');
  await page.goto('/profile');
  await page.getByRole('button',{name:'Все достижения'}).click();
  await page.getByRole('dialog',{name:'Достижения'}).getByRole('button',{name:/Победитель/}).click();
  await page.getByRole('button',{name:'Закрепить в профиле'}).click();
  expect((await sent).postDataJSON()).toEqual({pinnedAchievement:'winner'});
});

test('peer profile retains sports information without private settings',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:390,height:844});await mock(page,'dark',null);await page.goto('/players/1');
  const sheet=page.getByRole('dialog',{name:'Профиль игрока'});await expect(sheet.locator('.player-statistics')).toBeVisible();
  await expect(sheet.getByText('Достижения',{exact:true})).toBeVisible();
  await expect(sheet.getByText('Ничего не закреплено')).toBeVisible();
  await sheet.getByRole('button',{name:'Все достижения'}).click();
  await page.getByRole('dialog',{name:'Достижения'}).getByRole('button',{name:/Бомбардир/}).click();
  await expect(page.getByRole('dialog',{name:'Бомбардир'}).locator('.achievement-ladder li')).toHaveCount(7);
  await expect(page.getByRole('button',{name:/Закрепить/})).toHaveCount(0);
  await expect(sheet.getByText('Настройка профиля',{exact:true})).toHaveCount(0);
  await expect(sheet.getByText(/Kaspi/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
for(const theme of ['dark','light','black','white'])test(`rating keeps its tier colours and the empty medal stays a hexagon outline (${theme})`,async({page})=>{
  await page.setViewportSize({width:390,height:844});await mock(page,theme,null);await page.goto('/profile');
  const empty=page.locator('.achievement-pinned .achievement-medal[data-empty]');
  await expect(empty).toBeVisible();
  expect(await empty.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await page.getByRole('region',{name:'Профиль игрока'}).getByRole('button',{name:/Рейтинг 2,9 из 10/}).click();
  const legend=page.locator('.rating-legend .rating-emblem>strong');
  await expect(legend).toHaveCount(5);
  const colours=await legend.evaluateAll(els=>els.map(el=>getComputedStyle(el).color));
  expect(new Set(colours).size).toBe(5);
  const [r,g,b]=colours[1].match(/\d+/g)!.map(Number);
  expect(g).toBeGreaterThan(r+40);expect(g).toBeGreaterThan(b+40);
});
