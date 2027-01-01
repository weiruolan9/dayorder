import { dateControl } from './date-control.js?v=64ecfdcd6719';
import { renderReminderFields } from './reminder-fields.js?v=f2773774e778';
import { habitDone, habitDue, habitNeedsReminder, habitRecovery, habitSchedule, habitStatuses, habitWeek, habitWeekdays, habitWeekStart } from './habits.mjs?v=a8fc81b03226';
import { planDate } from './plans.js?v=92741713b582';

const escape = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const icon = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const attrs = (habit, date) => `data-habit="${escape(habit.id)}"${date ? ` data-date="${date}"` : ''}`;
const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
const button = (action, title, extra = '', style = 'button-secondary') => `<button type="button" class="button ${style}" data-action="${action}" ${extra}>${title}</button>`;
const field = (title, markup) => `<label class="form-field"><span>${title}</span>${markup}</label>`;
const heading = (title) => `<div class="dialog-heading"><h2>${title}</h2><button type="button" class="icon-button" data-action="close-editor" aria-label="关闭">${icon('close')}</button></div>`;
const footer = (remove = '', label = '保存') => `<p class="form-error" role="alert" hidden></p><div class="dialog-actions">${remove}${button('close-editor','取消')}<button type="submit" class="button button-primary">${label}</button></div>`;
const entryFor = (entries, habit, date) => entries.find((entry) => entry.habitId === habit.id && entry.date === date && !entry.deleted);

function markButtons(habit, date, entry) {
  const data = attrs(habit, date);
  if (entry) {
    const amount = (entry.status === 'reduce' || entry.amount > 0) ? ` · ${entry.amount}${escape(habit.unit)}` : '';
    return `<span class="habit-mark ${habitDone(entry) ? 'is-done' : ''}">${habitStatuses[entry.status]}${amount}</span>${button('log-habit','修改', data)}`;
  }
  if (habit.kind === 'reduce') return button('log-habit', '记今天的用量', data, 'button-primary');
  return `${button('mark-habit','完成',`${data} data-status="standard"`,'button-primary')}${habit.minimum ? button('mark-habit','最小版',`${data} data-status="minimum"`) : ''}${button('log-habit','更多',data,'button-quiet')}`;
}

export function renderHabitToday({ habits, entries, date }) {
  const due = habits.filter((habit) => habitDue(habit, date) && (entryFor(entries, habit, date) || habitNeedsReminder(habit, entries, date)));
  return `<section class="task-section habit-today" aria-label="今日习惯"><div class="section-heading"><h2>习惯</h2>${button('open-habits',habits.length ? '查看习惯' : '设置习惯')}</div>
    ${due.length ? `<ul class="habit-today-list">${due.map((habit) => {
      const entry = entryFor(entries, habit, date);
      const cue = [habit.cue, habit.standard, habit.location].filter(Boolean).join(' · ');
      const trigger = habits.find(({ id }) => id === habit.triggerHabitId);
      const ready = trigger && habitDone(entryFor(entries, trigger, date));
      const recovery = !entry && habitRecovery(habit, entries, date);
      return `<li class="habit-today-row"><div class="habit-today-copy"><strong>${escape(habit.title)}</strong>
        ${cue ? `<span>${escape(cue)}</span>` : ''}${ready ? `<span class="habit-recovery">${escape(trigger.title)}已完成，可以接着做这一项。</span>` : ''}
        ${recovery ? `<span class="habit-recovery">今天接着做${habit.minimum ? `，先${escape(habit.minimum)}` : ''}。</span>` : ''}</div>
        <div class="habit-actions">${markButtons(habit,date,entry)}</div></li>`;
    }).join('')}</ul>` : `<div class="list-empty"><strong>${habits.length ? '今天没有待做的习惯' : '从一个小动作开始'}</strong>${habits.length ? '' : button('new-habit','添加习惯','','button-primary')}</div>`}
  </section>`;
}

function habitCard(habit, entries, plans, date, today) {
  const week = habitWeek(habit, entries, date, today);
  const schedule = habitSchedule(habit, today);
  const parent = plans.find(({ id }) => id === habit.planId);
  const actions = attrs(habit);
  const summary = habit.kind === 'reduce' ? `本周 ${week.amount}${escape(habit.unit)} / 上限 ${week.limit}${escape(habit.unit)}${week.logged ? week.withinLimit ? ` · 已记录 ${week.logged} 天` : ' · 已超上限' : ' · 暂无用量记录'}`
    : `按计划完成 ${week.credited}/${week.target} 次${week.minimum ? ` · 最小版 ${week.minimum} 次` : ''}${week.missed ? ` · 错过 ${week.missed} 次` : ''}`;
  return `<article class="habit-card" ${actions}>
    <div class="section-heading"><div class="habit-today-copy"><h2>${escape(habit.title)}</h2><span>${schedule?.paused ? '已暂停' : habit.kind === 'reduce' ? '减少型习惯' : '养成型习惯'}${habit.time ? ` · ${habit.time} 提醒` : ''}</span></div>${button('edit-habit','编辑',actions)}</div>
    ${habit.standard ? `<p class="habit-detail">${escape(habit.standard)}</p>` : ''}
    ${habit.minimum ? `<p class="habit-detail">最小版 · ${escape(habit.minimum)}</p>` : ''}
    ${habit.identity ? `<p class="habit-detail">${escape(habit.identity)}</p>` : ''}
    ${habit.reward ? `<p class="habit-detail">搭配或奖励 · ${escape(habit.reward)}</p>` : ''}
    ${habit.kind === 'reduce' && (habit.obstacle || habit.replacement) ? `<p class="habit-detail">${[habit.obstacle && `触发：${escape(habit.obstacle)}`, habit.replacement && `替代：${escape(habit.replacement)}`].filter(Boolean).join(' · ')}</p>` : ''}
    ${parent ? `<div class="habit-actions">${button('show-plan',`计划 · ${escape(parent.title)}`,`data-plan="${escape(parent.id)}"`,'button-quiet')}</div>` : ''}
    <p class="habit-summary">${summary}</p>
    <div class="habit-days" role="group" aria-label="一周打卡">${week.days.map(({ date: day, due, entry }, index) => {
      const status = entry ? habitStatuses[entry.status] : due ? '待记录' : '无安排';
      return `<button type="button" class="habit-day${due ? ' is-due' : ''}${habitDone(entry) ? ' is-done' : ''}" data-action="log-habit" ${attrs(habit,day)} ${day > today || day < habit.startDate ? 'disabled' : ''} aria-label="${shortDate(day)} ${status}"><span>${habitWeekdays[index].slice(1)}</span><strong>${shortDate(day)}</strong><small>${entry?.status === 'reduce' ? escape(String(entry.amount)) : habitDone(entry) ? '✓' : entry ? status : '·'}</small></button>`;
    }).join('')}</div>
  </article>`;
}

export function renderHabits({ habits, entries, reviews, plans, date, today, filter, advanced = true }) {
  const start = habitWeekStart(date), end = planDate(start, 6);
  const review = reviews.find(({ date }) => date === start);
  const selected = habits.filter((habit) => filter === 'all' || habit.kind === filter);
  return `<div class="habits-page"><div class="habit-toolbar"><div class="filter-bar" aria-label="习惯类型" ${advanced ? '' : 'hidden'}>${[['all','全部'],['build','养成'],['reduce','减少']].map(([key,label]) => `<button type="button" class="filter-chip" data-action="habit-filter" data-filter="${key}" aria-pressed="${key === filter}">${label}</button>`).join('')}</div>
    <div class="habit-period">${button('habit-prev','‹','aria-label="上一周"')}<strong>${start} 至 ${shortDate(end)}</strong>${button('habit-next','›',`aria-label="下一周" ${end >= today ? 'disabled' : ''}`)}${button('habit-current','本周')}</div></div>
    ${selected.length ? `<div class="habit-card-list">${selected.map((habit) => habitCard(habit,entries,plans,date,today)).join('')}</div>` : `<div class="list-empty"><strong>${habits.length ? '这个分类还没有习惯' : '还没有习惯'}</strong>${button('new-habit','新建习惯','','button-primary')}</div>`}
    ${advanced && habits.length ? `<section class="habit-card habit-review"><div class="section-heading"><h2>周复盘</h2>${button('edit-habit-review',review ? '编辑复盘' : '写复盘',`data-date="${start}"`)}</div>
      ${review ? `<p class="habit-detail">${escape(review.keep)}</p><p class="habit-detail">${escape(review.adjust)}</p>` : '<p class="habit-detail">记下本周什么安排最顺手，以及下周想调整的一件事。</p>'}</section>` : ''}</div>`;
}

const input = (name,value='',placeholder='') => `<input name="${name}" maxlength="${{title:120,minimum:160,unit:16,location:120,reward:160}[name] || 240}" value="${escape(value)}" placeholder="${escape(placeholder)}" ${name === 'title' ? 'required autofocus' : ''}>`;
const textarea = (name,value='',limit=3000) => `<textarea name="${name}" maxlength="${limit}" rows="3">\n${escape(value)}</textarea>`;
const options = (items, value) => items.map(([id, label]) => `<option value="${escape(id)}" ${id === value ? 'selected' : ''}>${escape(label)}</option>`).join('');

export function renderHabitEditor({ habit, habits, plans, date, advanced = true }) {
  const sched = habit?.schedules.at(-1) || { frequency:'daily', days:[1], target:3, limit:0, paused:false };
  const kind = habit?.kind || 'build';
  const remove = habit ? button('delete-record','删除习惯','','button-danger') : '';
  return `${heading(habit ? '编辑习惯' : '新建习惯')}${field('习惯名称',input('title',habit?.title,'例如：晚饭后读书'))}
    ${habit || !advanced ? `<input type="hidden" name="habit-kind" value="${kind}">` : field('类型',`<select name="habit-kind">${options([['build','养成一个习惯'],['reduce','减少一个习惯']],kind)}</select>`)}
    ${field('具体行动',input('standard',habit?.standard,kind === 'reduce' ? '例如：减少睡前刷手机' : '例如：读 10 分钟'))}
    <div class="habit-minimum-settings" ${kind === 'reduce' ? 'hidden' : ''}>${field('最小版',input('minimum',habit?.minimum,'忙时可以只读一页'))}</div>
    <div class="form-grid">${field('频率',`<select name="frequency">${options([['daily','每天'],['weekdays','固定星期几'],['weekly',kind === 'reduce' ? '每周记录' : '每周任意做几次']],sched.frequency)}</select>`)}${field('开始日期',dateControl({name:'start-date',value:habit?.startDate||date,required:true,readOnly:Boolean(habit)}))}</div>
    <div class="habit-weekday-settings" ${sched.frequency === 'weekdays' ? '' : 'hidden'}><span class="habit-label">选择星期几</span><div class="plan-weekdays">${habitWeekdays.map((label,index)=>`<label class="plan-weekday"><input type="checkbox" name="day" value="${index+1}" ${sched.days.includes(index+1) ? 'checked' : ''}><span>${label.slice(1)}</span></label>`).join('')}</div></div>
    <div class="habit-quota-settings" ${sched.frequency === 'weekly' && kind === 'build' ? '' : 'hidden'}>${field('每周目标次数',`<input type="number" name="target" min="1" max="7" value="${sched.target}">`)}</div>
    <div class="habit-limit-settings" ${kind === 'reduce' ? '' : 'hidden'}>${field('每周用量上限',`<input type="number" name="limit" min="0" max="100000" step="0.01" value="${sched.limit}">`)}</div>
    ${field('记录单位（可选）',input('unit',habit?.unit,'次、分钟或页'))}
    ${advanced ? renderReminderFields('habit', habit) : ''}
    ${habit ? `<label class="plan-entry-checkbox"><input type="checkbox" name="paused" ${(habitSchedule(habit,date)||sched).paused ? 'checked' : ''}>暂停这项习惯</label><p class="form-help">频率和上限的修改从下一周起生效。暂停或恢复从今天起生效。</p>` : ''}
    <details class="custom-fields" ${advanced ? '' : 'hidden'}><summary>触发条件、动机与关联</summary><div class="habit-extra">
      ${field('我想成为怎样的人',input('identity',habit?.identity,'例如：我想成为一个每天阅读的人'))}
      ${field('提示或既有动作',input('cue',habit?.cue,'例如：晚饭收碗后'))}
      ${field('地点',input('location',habit?.location,'例如：客厅沙发'))}
      ${field('环境准备',input('context',habit?.context,'例如：把书放到沙发上'))}
      ${field('搭配喜欢的事或奖励',input('reward',habit?.reward,'例如：散步时听喜欢的播客'))}
      ${field('容易发生的场景或阻碍',input('obstacle',habit?.obstacle,'例如：躺下时想刷手机'))}
      ${field('替代动作或增加阻力',input('replacement',habit?.replacement,'例如：把手机留在客厅'))}
      ${field('接在另一项习惯后',`<select name="trigger-habit-id">${options([['','不关联'],...habits.filter(({id})=>id!==habit?.id).map(({id,title})=>[id,title])],habit?.triggerHabitId||'')}</select>`)}
      ${field('关联计划',`<select name="plan-id">${options([['','不关联'],...plans.map(({id,title})=>[id,title])],habit?.planId||'')}</select>`)}
    </div></details>${footer(remove)}`;
}

export function renderHabitEntry({ habit, entry, notes, date, today }) {
  const statuses = habit.kind === 'reduce' ? [['reduce','已记录'],['skip','未记用量'],['rest','休息']]
    : [['standard','标准版'],['minimum','最小版'],['skip','未做'],['rest','休息']];
  const cue = [habit.cue,habit.location,habit.context].filter(Boolean).map(escape).join(' · ');
  const remove = entry ? button('delete-record','撤销这次记录','','button-danger') : '';
  return `${heading('记录习惯')}<div class="plan-edit-heading"><strong>${escape(habit.title)}</strong>${cue ? `<p class="form-help">${cue}</p>` : ''}${habit.identity ? `<p class="form-help">${escape(habit.identity)}</p>` : ''}</div>
    ${field('日期',dateControl({name:'date',value:date,min:habit.startDate,max:today,required:true,readOnly:Boolean(entry)}))}
    ${field('状态',`<select name="status">${options(statuses,entry?.status||statuses[0][0])}</select>`)}
    ${habit.unit || habit.kind === 'reduce' ? field(`用量${habit.unit ? `（${escape(habit.unit)}）` : ''}`,`<input type="number" name="amount" min="0" max="100000" step="0.01" value="${entry?.amount ?? ''}" placeholder="0">`) : ''}
    ${field('随手记',textarea('notes',entry?.notes,2000))}
    ${notes.length ? field('关联一条速记',`<select name="note-id">${options([['','不关联'],...notes.map(({id,title,body})=>[id,title||body.slice(0,34)])],entry?.noteId||'')}</select>`) : ''}
    ${entry?.noteId && notes.some(({id})=>id===entry.noteId) ? button('edit-note','打开关联速记',`data-id="${escape(entry.noteId)}"`) : ''}${footer(remove,'保存记录')}`;
}

export function renderHabitReview({ review, date }) {
  return `${heading('周复盘')}<p class="form-help">${date} 开始的一周</p>${field('什么安排值得保留？',textarea('keep',review?.keep))}${field('下周想调整哪一件事？',textarea('adjust',review?.adjust))}${footer(review ? button('delete-record','删除复盘','','button-danger') : '')}`;
}
