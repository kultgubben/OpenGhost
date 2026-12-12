'use strict';
// What typed words mean (calendar-words.js), on Tuesday 24 November 2026 at 15:40 in Paris.
const path = require('node:path');
const W = require(path.join(__dirname, '..', 'calendar-words.js'));
const now = new Date(2026, 10, 24, 15, 40).getTime();
const pick = (text, keys = ['title', 'kind', 'date', 'time', 'dur', 'rule', 'remind', 'tag', 'priority']) => { const out = W.read(text, { now }); const o = {}; for (const k of keys) if (out[k] != null && out[k] !== 0 && out[k] !== false) o[k] = out[k]; return o; };
const MWF = { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }, { n: 0, day: 5 }] };

module.exports = check => {
 check('завтра в 9 пробежка', pick('завтра в 9 пробежка'), { title: 'Пробежка', kind: 'task', date: '2026-11-25', time: '09:00' });
 check('Пробежка завтра в 9:30', pick('Пробежка завтра в 9:30'), { title: 'Пробежка', kind: 'task', date: '2026-11-25', time: '09:30' });
 check('A time already past today is tomorrow\'s', pick('позвонить маме в 10'), { title: 'Позвонить маме', kind: 'task', date: '2026-11-25', time: '10:00' });
 check('A time still ahead is today\'s', pick('позвонить маме в 18:30'), { title: 'Позвонить маме', kind: 'task', date: '2026-11-24', time: '18:30' });
 check('в 7 вечера', pick('ужин с Пьером в 7 вечера'), { title: 'Ужин с Пьером', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 check('A weekday: the coming one', pick('звонок маме в пт 18:30 #семья'), { title: 'Звонок маме', kind: 'task', date: '2026-11-27', time: '18:30', tag: 'семья' });
 check('в следующую пятницу', pick('стоматолог в следующую пятницу в 14:00'), { title: 'Стоматолог', kind: 'task', date: '2026-12-04', time: '14:00' });
 check('A range of time makes an event', pick('встреча с Анной с 10 до 11:30 в четверг'), { title: 'Встреча с Анной', kind: 'event', date: '2026-11-26', time: '10:00', dur: 90 });
 check('A date by its month', pick('день рождения Лизы 3 декабря'), { title: 'День рождения Лизы', kind: 'task', date: '2026-12-03' });
 check('A date passed this year is next year\'s', pick('отпуск 10.03'), { title: 'Отпуск', kind: 'task', date: '2027-03-10' });
 check('A repeat on days of the week', pick('по пн, ср, пт в 7 зарядка'), { title: 'Зарядка', kind: 'task', date: '2026-11-25', time: '07:00', rule: MWF });
 check('по понедельникам и средам', pick('бассейн по понедельникам и средам в 19'), { title: 'Бассейн', kind: 'task', date: '2026-11-25', time: '19:00', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }] } });
 check('каждый день', pick('Отжимания ×100 каждый день в 8'), { title: 'Отжимания ×100', kind: 'task', date: '2026-11-25', time: '08:00', rule: { freq: 'daily' } });
 check('по будням', pick('планёрка по будням в 9:30 на 15 минут'), { title: 'Планёрка', kind: 'event', date: '2026-11-25', time: '09:30', dur: 15, rule: { freq: 'weekly', byday: [1, 2, 3, 4, 5].map(day => ({ n: 0, day })) } });
 check('A reminder before', pick('стоматолог завтра в 14:30 напомни за 30 минут'), { title: 'Стоматолог', kind: 'task', date: '2026-11-25', time: '14:30', remind: 30 });
 check('за час', pick('поезд в пятницу в 8:10 за час'), { title: 'Поезд', kind: 'event', date: '2026-11-27', time: '08:10', dur: 60, remind: 60 });
 check('через 2 часа', pick('проверить духовку через 2 часа'), { title: 'Проверить духовку', kind: 'task', date: '2026-11-24', time: '17:40' });
 check('«до пятницы» is the day it is due', pick('отчёт до пятницы !!'), { title: 'Отчёт', kind: 'task', date: '2026-11-27', priority: 2 });
 check('No day, no time: a task in the list', pick('купить корм коту'), { title: 'Купить корм коту', kind: 'task' });
 check('Numbers that are part of the title stay', pick('Отжимания ×100'), { title: 'Отжимания ×100', kind: 'task' });
 check('весь день', pick('переезд 5 декабря весь день'), { title: 'Переезд', kind: 'event', date: '2026-12-05' });
 // English.
 check('meeting tomorrow 10-11', pick('meeting tomorrow 10-11'), { title: 'Meeting', kind: 'event', date: '2026-11-25', time: '10:00', dur: 60 });
 check('Lunch with Anna on friday at 1pm', pick('Lunch with Anna on friday at 1pm'), { title: 'Lunch with Anna', kind: 'event', date: '2026-11-27', time: '13:00', dur: 60 });
 check('every monday and wednesday', pick('gym every monday and wednesday at 7pm remind me 15 min before'), { title: 'Gym', kind: 'task', date: '2026-11-25', time: '19:00', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }] }, remind: 15 });
 check('Dec 3', pick('Pay rent Dec 3'), { title: 'Pay rent', kind: 'task', date: '2026-12-03' });
 check('tonight', pick('call mom tonight'), { title: 'Call mom', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 // Italian and French.
 check('cena venerdì alle 20', pick('cena venerdì alle 20'), { title: 'Cena', kind: 'event', date: '2026-11-27', time: '20:00', dur: 60 });
 check('dentiste mardi à 14h30', pick('dentiste mardi à 14h30'), { title: 'Dentiste', kind: 'task', date: '2026-11-24', time: '14:30' });
 check('tous les jours à 7h', pick('méditation tous les jours à 7h'), { title: 'Méditation', kind: 'task', date: '2026-11-25', time: '07:00', rule: { freq: 'daily' } });
 check('domani mattina', pick('chiamare Marco domani mattina'), { title: 'Chiamare Marco', kind: 'task', date: '2026-11-25', time: '09:00' });
 // Portuguese.
 check('almoço com Ana amanhã às 13:00', pick('almoço com Ana amanhã às 13:00'), { title: 'Almoço com Ana', kind: 'event', date: '2026-11-25', time: '13:00', dur: 60 });
 check('reunião das 10 às 11:30 na quinta', pick('reunião das 10 às 11:30 na quinta'), { title: 'Reunião', kind: 'event', date: '2026-11-26', time: '10:00', dur: 90 });
 check('academia toda segunda e quarta às 19h lembrar 15 min antes', pick('academia toda segunda e quarta às 19h lembrar 15 min antes'), { title: 'Academia', kind: 'task', date: '2026-11-25', time: '19:00', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }] }, remind: 15 });
 check('aniversário da Ana 3 de dezembro', pick('aniversário da Ana 3 de dezembro'), { title: 'Aniversário da Ana', kind: 'task', date: '2026-12-03' });
 check('jantar hoje à noite', pick('jantar com Pedro hoje à noite'), { title: 'Jantar com Pedro', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 check('daqui a 2 horas', pick('tirar bolo do forno daqui a 2 horas'), { title: 'Tirar bolo do forno', kind: 'task', date: '2026-11-24', time: '17:40' });
 check('dias úteis às 9h', pick('alinhamento nos dias úteis às 9h por 15 minutos'), { title: 'Alinhamento', kind: 'event', date: '2026-11-25', time: '09:00', dur: 15, rule: { freq: 'weekly', byday: [1, 2, 3, 4, 5].map(day => ({ n: 0, day })) } });
 // Chinese.
 check('明天下午1点和小安吃午饭', pick('明天下午1点和小安吃午饭'), { title: '和小安吃午饭', kind: 'event', date: '2026-11-25', time: '13:00', dur: 60 });
 check('周四上午10点到11点半开会', pick('周四上午10点到11点半开会'), { title: '开会', kind: 'event', date: '2026-11-26', time: '10:00', dur: 90 });
 check('每周一和周三晚上7点健身提前15分钟提醒', pick('每周一和周三晚上7点健身提前15分钟提醒'), { title: '健身', kind: 'task', date: '2026-11-25', time: '19:00', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }] }, remind: 15 });
 check('安娜生日 12月3日', pick('安娜生日 12月3日'), { title: '安娜生日', kind: 'task', date: '2026-12-03' });
 check('今晚聚餐', pick('今晚聚餐'), { title: '聚餐', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 check('2小时后检查烤箱', pick('2小时后检查烤箱'), { title: '检查烤箱', kind: 'task', date: '2026-11-24', time: '17:40' });
 check('工作日早上9点站会持续15分钟', pick('工作日早上9点站会持续15分钟'), { title: '站会', kind: 'event', date: '2026-11-25', time: '09:00', dur: 15, rule: { freq: 'weekly', byday: [1, 2, 3, 4, 5].map(day => ({ n: 0, day })) } });
 check('下周五下午2点看牙医 #健康', pick('下周五下午2点看牙医 #健康'), { title: '看牙医', kind: 'task', date: '2026-12-04', time: '14:00', tag: '健康' });
 // Ukrainian.
 check('завтра о 9 пробіжка', pick('завтра о 9 пробіжка'), { title: 'Пробіжка', kind: 'task', date: '2026-11-25', time: '09:00' });
 check('вечеря з Петром о 7 вечора', pick('вечеря з Петром о 7 вечора'), { title: 'Вечеря з Петром', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 check('A Ukrainian tag keeps its apostrophe', pick('дзвінок мамі в пт 18:30 #сім\'я'), { title: 'Дзвінок мамі', kind: 'event', date: '2026-11-27', time: '18:30', dur: 60, tag: 'сім\'я' });
 check('наступної п\'ятниці', pick('стоматолог наступної п\'ятниці о 14:00'), { title: 'Стоматолог', kind: 'task', date: '2026-12-04', time: '14:00' });
 check('з 10 до 11:30 у четвер', pick('зустріч з Анною з 10 до 11:30 у четвер'), { title: 'Зустріч з Анною', kind: 'event', date: '2026-11-26', time: '10:00', dur: 90 });
 check('3 грудня', pick('день народження Лізи 3 грудня'), { title: 'День народження Лізи', kind: 'task', date: '2026-12-03' });
 check('по понеділках і середах', pick('басейн по понеділках і середах о 19'), { title: 'Басейн', kind: 'task', date: '2026-11-25', time: '19:00', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }] } });
 check('щодня', pick('Віджимання ×100 щодня о 8'), { title: 'Віджимання ×100', kind: 'task', date: '2026-11-25', time: '08:00', rule: { freq: 'daily' } });
 check('по буднях на 15 хвилин', pick('планірка по буднях о 9:30 на 15 хвилин'), { title: 'Планірка', kind: 'event', date: '2026-11-25', time: '09:30', dur: 15, rule: { freq: 'weekly', byday: [1, 2, 3, 4, 5].map(day => ({ n: 0, day })) } });
 check('нагадай за 30 хвилин', pick('стоматолог завтра о 14:30 нагадай за 30 хвилин'), { title: 'Стоматолог', kind: 'task', date: '2026-11-25', time: '14:30', remind: 30 });
 check('через 2 години', pick('перевірити духовку через 2 години'), { title: 'Перевірити духовку', kind: 'task', date: '2026-11-24', time: '17:40' });
 check('кожні 2 тижні', pick('прибирання кожні 2 тижні'), { title: 'Прибирання', kind: 'task', date: '2026-11-24', rule: { freq: 'weekly', interval: 2 } });
 check('у середу ввечері', pick('зустріч у середу ввечері'), { title: 'Зустріч', kind: 'event', date: '2026-11-25', time: '19:00', dur: 60 });
 check('«о» with no Ukrainian letter, the app speaking Ukrainian', (() => { globalThis.I18n = { lang: 'uk' }; try { return pick('по пн, ср, пт о 7 зарядка'); } finally { delete globalThis.I18n; } })(), { title: 'Зарядка', kind: 'task', date: '2026-11-25', time: '07:00', rule: MWF });
 check('Russian «о 2 вариантах» is no time', pick('поговорить о 2 вариантах в 5'), { title: 'Поговорить о 2 вариантах', kind: 'task', date: '2026-11-25', time: '05:00' });
 check('Russian «2 грудки» is no month', pick('купить 2 грудки'), { title: 'Купить 2 грудки', kind: 'task' });
 // Marks for the field.
 check('Spans mark what was read', W.read('завтра в 9 пробежка', { now }).spans.map(s => s.what), ['date', 'time']);
 // Swedish.
 check('sv: i morgon kl 9', pick('möte i morgon kl 9'), { title: 'Möte', kind: 'event', date: '2026-11-25', time: '09:00', dur: 60 });
 check('sv: på fredag kl 14', pick('tandläkare på fredag kl 14'), { title: 'Tandläkare', kind: 'event', date: '2026-11-27', time: '14:00', dur: 60 });
 check('sv: a weekday with no little word', pick('ring mamma fredag 18:00'), { title: 'Ring mamma', kind: 'task', date: '2026-11-27', time: '18:00' });
 check('sv: nästa fredag, and «kl 8.10» is a time', pick('flyg nästa fredag kl 8.10 påminn mig 1 timme innan'), { title: 'Flyg', kind: 'event', date: '2026-12-04', time: '08:10', dur: 60, remind: 60 });
 check('sv: ikväll', pick('middag med Anna ikväll'), { title: 'Middag med Anna', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 check('sv: i övermorgon', pick('bio i övermorgon kl 20'), { title: 'Bio', kind: 'task', date: '2026-11-26', time: '20:00' });
 check('sv: i morgon bitti', pick('löpning i morgon bitti'), { title: 'Löpning', kind: 'task', date: '2026-11-25', time: '09:00' });
 check('sv: halv 8 is 7:30', pick('frukost halv 8 i morgon'), { title: 'Frukost', kind: 'event', date: '2026-11-25', time: '07:30', dur: 60 });
 check('sv: kl 7 på kvällen', pick('middag kl 7 på kvällen'), { title: 'Middag', kind: 'event', date: '2026-11-24', time: '19:00', dur: 60 });
 check('sv: från … till', pick('möte från 10 till 11:30 på torsdag'), { title: 'Möte', kind: 'event', date: '2026-11-26', time: '10:00', dur: 90 });
 check('sv: how long', pick('möte imorgon kl. 9.30 i 45 minuter'), { title: 'Möte', kind: 'event', date: '2026-11-25', time: '09:30', dur: 45 });
 check('sv: om 2 timmar', pick('kolla ugnen om 2 timmar'), { title: 'Kolla ugnen', kind: 'task', date: '2026-11-24', time: '17:40' });
 check('sv: om en halvtimme', pick('ring banken om en halvtimme'), { title: 'Ring banken', kind: 'task', date: '2026-11-24', time: '16:10' });
 check('sv: varje måndag', pick('gym varje måndag'), { title: 'Gym', kind: 'task', date: '2026-11-30', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }] } });
 check('sv: på måndagar och onsdagar', pick('simning på måndagar och onsdagar kl 19'), { title: 'Simning', kind: 'task', date: '2026-11-25', time: '19:00', rule: { freq: 'weekly', byday: [{ n: 0, day: 1 }, { n: 0, day: 3 }] } });
 check('sv: varje dag', pick('träna varje dag kl 7'), { title: 'Träna', kind: 'task', date: '2026-11-25', time: '07:00', rule: { freq: 'daily' } });
 check('sv: på vardagar', pick('avstämning på vardagar kl 9:15 i 15 min'), { title: 'Avstämning', kind: 'event', date: '2026-11-25', time: '09:15', dur: 15, rule: { freq: 'weekly', byday: [1, 2, 3, 4, 5].map(day => ({ n: 0, day })) } });
 check('sv: varannan vecka', pick('städa varannan vecka'), { title: 'Städa', kind: 'task', date: '2026-11-24', rule: { freq: 'weekly', interval: 2 } });
 check('sv: var 3:e dag', pick('tvätta var 3:e dag'), { title: 'Tvätta', kind: 'task', date: '2026-11-24', rule: { freq: 'daily', interval: 3 } });
 check('sv: a date by its month', pick('födelsedag Lisa 3 december'), { title: 'Födelsedag Lisa', kind: 'task', date: '2026-12-03' });
 check('sv: den 25:e mars, passed this year', pick('semester den 25:e mars'), { title: 'Semester', kind: 'task', date: '2027-03-25' });
 check('sv: maj', pick('hämta paket 1 maj'), { title: 'Hämta paket', kind: 'task', date: '2027-05-01' });
 check('sv: hela dagen', pick('flytt 5 december hela dagen'), { title: 'Flytt', kind: 'event', date: '2026-12-05' });
 check('sv: «till fredag» is the day it is due', pick('rapport till fredag viktigt'), { title: 'Rapport', kind: 'task', date: '2026-11-27', priority: 2 });
 check('sv: a tag and how much it matters', pick('rapport !! #jobb'), { title: 'Rapport', kind: 'task', tag: 'jobb', priority: 2 });
 check('sv: no day, no time', pick('köpa kattmat'), { title: 'Köpa kattmat', kind: 'task' });
 check('sv: kvart över 8', pick('frukost kvart över 8 i morgon'), { title: 'Frukost', kind: 'event', date: '2026-11-25', time: '08:15', dur: 60 });
 check('sv: kvart i 8', pick('ring Per kl kvart i 8 i morgon'), { title: 'Ring Per', kind: 'task', date: '2026-11-25', time: '07:45' });
 check('sv: tio över 9 på kvällen', pick('film tio över 9 på kvällen'), { title: 'Film', kind: 'task', date: '2026-11-24', time: '21:10' });
 check('sv: fredag nästa vecka', pick('möte fredag nästa vecka kl 10'), { title: 'Möte', kind: 'event', date: '2026-12-04', time: '10:00', dur: 60 });
 check('sv: på tisdag nästa vecka', pick('lämna bilen på tisdag nästa vecka'), { title: 'Lämna bilen', kind: 'task', date: '2026-12-01' });
 // Little words Swedish shares with others are read only among Swedish ones, or while the app speaks Swedish.
 check('sv: «den 28» is not read in a text with no sign of Swedish', pick('betala hyran den 28'), { title: 'Betala hyran den 28', kind: 'task' });
 globalThis.I18n = { lang: 'sv' };
 check('sv: «den 28» is read while the app speaks Swedish', pick('betala hyran den 28'), { title: 'Betala hyran', kind: 'task', date: '2026-11-28' });
 delete globalThis.I18n;
 check('sv: an English «den» stays in the title', pick('clean the den tomorrow'), { title: 'Clean the den', kind: 'task', date: '2026-11-25' });
 check('sv: Portuguese «em» after a time is not «e.m.»', pick('reunião amanhã às 9 em casa'), { title: 'Reunião em casa', kind: 'event', date: '2026-11-25', time: '09:00', dur: 60 });
 check('sv: a date with a dot is still a date elsewhere', pick('отпуск 10.03'), { title: 'Отпуск', kind: 'task', date: '2027-03-10' });
};
