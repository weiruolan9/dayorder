import { dateControl } from './date-control.js?v=cd40a13bddec';
import { renderReminderFields } from './reminder-fields.js?v=e9612884f6d2';
import { habitCanStartCooldown, habitCooldownDueAt, habitDone, habitDue, habitNeedsReminder, habitRecovery, habitSchedule, habitSkipped, habitStatuses, habitWeek, habitWeekdays, habitWeekStart } from './habits.mjs?v=e5c1f6b17d8e';
import { planDate } from './plans.js?v=ed249683eb05';
import { SKIP_REASON_LIMIT } from './skips.mjs?v=39709a0a41ca';

const escape = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const icon = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const attrs = (habit, date) => `data-habit="${escape(habit.id)}"${date ? ` data-date="${date}"` : ''}`;
const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
const fullDate = (date) => `${date.slice(0, 4)}年${date.slice(5, 7)}月${date.slice(8)}日`;
const button = (action, title, extra = '', style = 'button-secondary') => `<button type="button" class="button ${style}" data-action="${action}" ${extra}>${title}</button>`;
const field = (title, markup) => `<label class="form-field"><span>${title}</span>${markup}</label>`;
const heading = (title) => `<div class="dialog-heading"><h2>${title}</h2><button type="button" class="icon-button" data-action="close-editor" aria-label="关闭">${icon('close')}</button></div>`;
const footer = (remove = '', label = '保存') => `<p class="form-error" role="alert" hidden></p><div class="dialog-actions">${remove}${button('close-editor','取消')}<button type="submit" class="button button-primary">${label}</button></div>`;
const entryFor = (entries, habit, date) => entries.find((entry) => entry.habitId === habit.id && entry.date === date && !entry.deleted);
const habitCategory = (habit) => habit.mode === 'cooldown' ? 'cooldown' : habit.kind;
const cooldownTimeFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function dateOf(timestamp) {
  const date = new Date(timestamp);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

function cooldownRemaining(deadline, now) {
  const minutes = Math.ceil((deadline - now) / 60000);
  if (minutes <= 0) return '冷静期已结束';
  const hours = Math.floor(minutes / 60);
  return hours ? `剩余 ${hours} 小时 ${minutes % 60} 分钟` : `剩余 ${minutes} 分钟`;
}

export function updateHabitCooldownClocks(root, now = Date.now()) {
  for (const clock of root.querySelectorAll('[data-cooldown-deadline]')) {
    const text = cooldownRemaining(Number(clock.dataset.cooldownDeadline), now);
    if (clock.textContent !== text) clock.textContent = text;
  }
  for (const button of root.querySelectorAll('[data-cooldown-finish-at]')) {
    button.disabled = now < Number(button.dataset.cooldownFinishAt);
  }
}

function markButtons(habit, date, entry) {
  const data = attrs(habit, date);
  if (entry) {
    if (habitSkipped(entry)) return `<span class="habit-mark is-skipped">已跳过</span>${button('log-habit', '修改', data)}`;
    const amount = (entry.status === 'reduce' || entry.amount > 0) ? ` · ${entry.amount}${escape(habit.unit)}` : '';
    const tone = habitDone(entry) ? ' is-done' : entry.status === 'reduce' ? ' is-logged' : '';
    return `<span class="habit-mark${tone}">${habitStatuses[entry.status]}${amount}</span>${button('log-habit','修改', data)}`;
  }
  const skip = button('skip-habit', '跳过', data, 'button-quiet');
  if (habit.kind === 'reduce') return button('log-habit', '记今天的用量', data, 'button-primary') + skip;
  return `${button('mark-habit','完成',`${data} data-status="standard"`,'button-primary')}${habit.minimum ? button('mark-habit','最小版',`${data} data-status="minimum"`) : ''}${button('log-habit','更多',data,'button-quiet')}${skip}`;
}

export function renderHabitToday({ habits, entries, date }) {
  const due = habits.filter((habit) => habitDue(habit, date) && (entryFor(entries, habit, date) || habitNeedsReminder(habit, entries, date)));
  return `<section class="task-section habit-today" aria-label="今日习惯"><div class="section-heading"><h2>习惯</h2>${button('open-habits',habits.length ? '查看习惯' : '设置习惯')}</div>
    ${due.length ? `<ul class="habit-today-list">${due.map((habit) => {
      const entry = entryFor(entries, habit, date);
      const skipped = habitSkipped(entry);
      const cue = skipped ? entry.skip.reason : [habit.cue, habit.standard, habit.location].filter(Boolean).join(' · ');
      const trigger = habits.find(({ id }) => id === habit.triggerHabitId);
      const ready = !skipped && trigger && habitDone(entryFor(entries, trigger, date));
      const recovery = !entry && habitRecovery(habit, entries, date);
      const tone = skipped ? ' is-skipped' : habitDone(entry) ? ' is-done' : '';
      return `<li class="habit-today-row${tone}"><div class="habit-today-copy"><strong>${escape(habit.title)}</strong>
        ${cue ? `<span${skipped ? ' class="habit-skip-reason"' : ''}>${escape(cue)}</span>` : ''}${ready ? `<span class="habit-recovery">${escape(trigger.title)}已完成，可以接着做这一项。</span>` : ''}
        ${recovery ? `<span class="habit-recovery">今天接着做${habit.minimum ? `，先${escape(habit.minimum)}` : ''}。</span>` : ''}</div>
        <div class="habit-actions">${markButtons(habit,date,entry)}</div></li>`;
    }).join('')}</ul>` : `<div class="list-empty"><strong>${habits.length ? '今天没有待做的习惯' : '从一个小动作开始'}</strong>${habits.length ? '' : button('new-habit','添加习惯','','button-primary')}</div>`}
  </section>`;
}

function cooldownList(habit, cooldowns, week, today, now) {
  const records = cooldowns.filter((item) => {
    if (item.habitId !== habit.id || item.deleted) return false;
    if (item.status === 'waiting') return true;
    const date = dateOf(item.startedAt);
    return date >= week.start && date <= week.end;
  }).sort((a, b) => Number(b.status === 'waiting') - Number(a.status === 'waiting') || b.startedAt - a.startedAt);
  if (habit.mode !== 'cooldown' && !records.length) return '';
  const start = habitCanStartCooldown(habit, today) ? button('start-cooldown', '开始冷静期', attrs(habit), 'button-primary') : '';
  return `<section class="habit-cooldown">
    <div class="habit-cooldown-heading"><strong>24 小时冷静期</strong>${start}</div>
    ${records.length ? `<ul class="habit-cooldown-list">${records.map((item) => {
      const deadline = habitCooldownDueAt(item);
      const waiting = item.status === 'waiting';
      const id = `data-id="${escape(item.id)}"`;
      const outcome = item.status === 'proceed' ? '已决定继续' : '已放弃';
      return `<li class="habit-cooldown-row"><div class="habit-today-copy">
        <strong>${escape(item.title || '冷静期')}</strong>
        ${waiting ? `<span>到期 ${cooldownTimeFormat.format(deadline)} · <strong class="habit-cooldown-status" data-cooldown-deadline="${deadline}">${cooldownRemaining(deadline, now)}</strong></span>`
          : `<span><strong class="habit-cooldown-status${item.status === 'proceed' ? ' is-done' : ''}">${outcome}</strong> · ${cooldownTimeFormat.format(item.startedAt)} 开始</span>`}
      </div>${waiting ? `<div class="habit-actions">${button('finish-cooldown', '继续', `${id} data-cooldown-finish-at="${deadline}" ${now < deadline ? 'disabled' : ''}`)}${button('skip-cooldown', '放弃', id, 'button-quiet')}</div>` : ''}</li>`;
    }).join('')}</ul>` : ''}</section>`;
}

function habitCard(habit, entries, cooldowns, plans, date, today, now) {
  const week = habitWeek(habit, entries, date, today);
  const schedule = habitSchedule(habit, today);
  const parent = plans.find(({ id }) => id === habit.planId);
  const actions = attrs(habit);
  const cooldown = habit.mode === 'cooldown';
  const period = habit.endDate ? `${habit.startDate} 至 ${habit.endDate}` : `${habit.startDate} 起`;
  const state = today < habit.startDate ? ' · 未开始' : habit.endDate && today > habit.endDate ? ' · 已结束' : schedule?.paused ? ' · 已暂停' : '';
  const type = cooldown ? '按需触发' : habit.kind === 'reduce' ? '减少型习惯' : '养成型习惯';
  const summary = habit.kind === 'reduce'
    ? `本周 <strong class="${week.withinLimit ? 'habit-summary-amount' : 'habit-summary-over'}">${week.amount}${escape(habit.unit)}</strong> / 上限 ${week.limit}${escape(habit.unit)}${week.logged ? week.withinLimit ? ` · 已记录 ${week.logged} 天` : ' · <span class="habit-summary-over">已超上限</span>' : ' · 暂无用量记录'}`
    : `按计划完成 <strong${week.credited ? ' class="habit-summary-done"' : ''}>${week.credited}/${week.target}</strong> 次${week.minimum ? ` · 最小版 ${week.minimum} 次` : ''}${week.missed ? ` · <span class="habit-summary-missed">错过 ${week.missed} 次</span>` : ''}`;
  return `<article class="habit-card" ${actions}>
    <div class="section-heading"><div class="habit-today-copy"><h2>${escape(habit.title)}</h2><span>${type}${schedule?.paused ? `<strong class="habit-state-paused">${state}</strong>` : state}${!cooldown && habit.time ? ` · ${habit.time} 提醒` : ''}</span><span>${period}</span></div>${button('edit-habit','编辑',actions)}</div>
    ${habit.standard ? `<p class="habit-detail">${escape(habit.standard)}</p>` : ''}
    ${!cooldown && habit.minimum ? `<p class="habit-detail">最小版 · ${escape(habit.minimum)}</p>` : ''}
    ${habit.identity ? `<p class="habit-detail">${escape(habit.identity)}</p>` : ''}
    ${habit.reward ? `<p class="habit-detail">搭配或奖励 · ${escape(habit.reward)}</p>` : ''}
    ${habit.kind === 'reduce' && (habit.obstacle || habit.replacement) ? `<p class="habit-detail">${[habit.obstacle && `触发：${escape(habit.obstacle)}`, habit.replacement && `替代：${escape(habit.replacement)}`].filter(Boolean).join(' · ')}</p>` : ''}
    ${parent ? `<div class="habit-actions">${button('show-plan',`计划 · ${escape(parent.title)}`,`data-plan="${escape(parent.id)}"`,'button-quiet')}</div>` : ''}
    ${cooldownList(habit, cooldowns, week, today, now)}
    ${!cooldown || week.recorded ? `<p class="habit-summary">${cooldown ? '打卡历史' : summary}</p>
    <div class="habit-days" role="group" aria-label="一周打卡">${week.days.map(({ date: day, due, entry, schedule }, index) => {
      const skipped = habitSkipped(entry);
      const status = skipped ? '已跳过' : entry ? habitStatuses[entry.status] : due ? '待记录' : '无安排';
      const enabled = day <= today && (entry || (!cooldown && schedule));
      const tone = skipped ? ' is-skipped' : habitDone(entry) ? ' is-done' : entry?.status === 'reduce' ? ' is-logged' : '';
      return `<button type="button" class="habit-day${due ? ' is-due' : ''}${tone}" data-action="log-habit" ${attrs(habit,day)} ${enabled ? '' : 'disabled'} ${day === today ? 'aria-current="date"' : ''} aria-label="${shortDate(day)} ${status}"><span>${habitWeekdays[index].slice(1)}</span><strong>${shortDate(day)}</strong><small>${skipped ? '跳过' : entry?.status === 'reduce' ? escape(String(entry.amount)) : habitDone(entry) ? '✓' : entry ? status : '·'}</small></button>`;
    }).join('')}</div>` : ''}
  </article>`;
}

export function renderHabits({ habits, entries, cooldowns = [], reviews, plans, date, today, filter, advanced = true, now = Date.now() }) {
  const start = habitWeekStart(date), end = planDate(start, 6);
  const review = reviews.find(({ date }) => date === start);
  const selected = habits.filter((habit) => filter === 'all' || habitCategory(habit) === filter);
  return `<div class="habits-page"><div class="habit-toolbar">
    <div class="habit-period">
      ${dateControl({ id: 'habit-jump-date', value: date, max: today, label: '选择习惯日期，跳转到对应周',
        rangeLabel: '选择日期', range: `${fullDate(start)} 至 ${fullDate(end)}` })}
      <div class="habit-period-actions" role="group" aria-label="按周切换">
        ${button('habit-prev', `${icon('left')}上一周`)}${button('habit-current', '本周')}${button('habit-next', `下一周${icon('right')}`, end >= today ? 'disabled' : '')}
      </div>
    </div>
    <div class="filter-bar" aria-label="习惯类型" ${advanced ? '' : 'hidden'}>${[['all','全部'],['build','养成'],['reduce','减少'],['cooldown','按需']].map(([key,label]) => `<button type="button" class="filter-chip" data-action="habit-filter" data-filter="${key}" aria-pressed="${key === filter}">${label}</button>`).join('')}</div>
    </div>
    ${selected.length ? `<div class="habit-card-list">${selected.map((habit) => habitCard(habit,entries,cooldowns,plans,date,today,now)).join('')}</div>` : `<div class="list-empty"><strong>${habits.length ? '这个分类还没有习惯' : '还没有习惯'}</strong>${button('new-habit','新建习惯','','button-primary')}</div>`}
    ${advanced && habits.length ? `<section class="habit-card habit-review"><div class="section-heading"><h2>周复盘</h2>${button('edit-habit-review',review ? '编辑复盘' : '写复盘',`data-date="${start}"`)}</div>
      ${review ? `<p class="habit-detail">${escape(review.keep)}</p><p class="habit-detail">${escape(review.adjust)}</p>` : '<p class="habit-detail">记下本周什么安排最顺手，以及下周想调整的一件事。</p>'}</section>` : ''}</div>`;
}

const input = (name,value='',placeholder='') => `<input name="${name}" maxlength="${{title:120,minimum:160,unit:16,location:120,reward:160}[name] || 240}" value="${escape(value)}" placeholder="${escape(placeholder)}" ${name === 'title' ? 'required autofocus' : ''}>`;
const textarea = (name,value='',limit=3000) => `<textarea name="${name}" maxlength="${limit}" rows="3">\n${escape(value)}</textarea>`;
const options = (items, value) => items.map(([id, label]) => `<option value="${escape(id)}" ${id === value ? 'selected' : ''}>${escape(label)}</option>`).join('');

export function renderHabitEditor({ habit, habits, plans, date, advanced = true }) {
  const sched = habit?.schedules.at(-1) || { frequency:'daily', days:[1], target:3, limit:0, paused:false };
  const kind = habit?.kind || 'build';
  const mode = habit?.mode || 'routine';
  const cooldown = mode === 'cooldown';
  const start = habit?.startDate || date;
  const end = habit?.endDate || '';
  const currentSchedule = habit?.schedules.findLast(({ from }) => from <= date) || habit?.schedules[0] || sched;
  const remove = habit ? button('delete-record','删除习惯','','button-danger') : '';
  return `${heading(habit ? '编辑习惯' : '新建习惯')}${field('习惯名称',input('title',habit?.title,'例如：晚饭后读书'))}
    ${advanced ? field('记录方式', `<select name="habit-mode">${options([['routine', '按计划打卡'], ['cooldown', '按需开启冷静期']], mode)}</select>`) : `<input type="hidden" name="habit-mode" value="${mode}">`}
    <div class="habit-kind-settings" ${cooldown ? 'hidden' : ''}>${habit || !advanced ? `<input type="hidden" name="habit-kind" value="${kind}">` : field('类型',`<select name="habit-kind">${options([['build','养成一个习惯'],['reduce','减少一个习惯']],kind)}</select>`)}</div>
    <div class="form-grid">${field('开始日期', dateControl({ name: 'start-date', value: start, required: true }))}
      ${field('结束日期（可选）', dateControl({ name: 'end-date', value: end, min: start }))}</div>
    ${field('具体行动',input('standard',habit?.standard,kind === 'reduce' ? '例如：减少睡前刷手机' : '例如：读 10 分钟'))}
    <fieldset class="habit-routine-settings" ${cooldown ? 'hidden disabled' : ''}>
      <div class="habit-minimum-settings" ${kind === 'reduce' ? 'hidden' : ''}>${field('最小版',input('minimum',habit?.minimum,'忙时可以只读一页'))}</div>
      ${field('频率',`<select name="frequency">${options([['daily','每天'],['weekdays','固定星期几'],['weekly',kind === 'reduce' ? '每周记录' : '每周任意做几次']],sched.frequency)}</select>`)}
      <div class="habit-weekday-settings" ${sched.frequency === 'weekdays' ? '' : 'hidden'}><span class="habit-label">选择星期几</span><div class="plan-weekdays">${habitWeekdays.map((label,index)=>`<label class="plan-weekday"><input type="checkbox" name="day" value="${index+1}" ${sched.days.includes(index+1) ? 'checked' : ''}><span>${label.slice(1)}</span></label>`).join('')}</div></div>
      <div class="habit-quota-settings" ${sched.frequency === 'weekly' && kind === 'build' ? '' : 'hidden'}>${field('每周目标次数',`<input type="number" name="target" min="1" max="7" value="${sched.target}">`)}</div>
      <div class="habit-limit-settings" ${kind === 'reduce' ? '' : 'hidden'}>${field('每周用量上限',`<input type="number" name="limit" min="0" max="100000" step="0.01" value="${sched.limit}">`)}</div>
      ${field('记录单位（可选）',input('unit',habit?.unit,'次、分钟或页'))}
      ${advanced ? renderReminderFields('habit', habit) : ''}
      ${habit ? '<p class="form-help">频率和上限的修改从下一周起生效。</p>' : ''}
    </fieldset>
    <fieldset class="habit-cooldown-settings" ${cooldown ? '' : 'hidden disabled'}>
      <p class="form-help">每次有需要时手动开启，24 小时后再决定。</p>
      ${advanced ? `<label class="plan-entry-checkbox"><input type="checkbox" name="notify-cooldown" ${habit?.notifyCooldown ? 'checked' : ''}>冷静期结束时提醒</label>` : ''}
    </fieldset>
    ${habit ? `<label class="plan-entry-checkbox"><input type="checkbox" name="paused" ${currentSchedule.paused ? 'checked' : ''}>暂停这项习惯</label><p class="form-help">暂停或恢复从今天起生效。</p>` : ''}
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

export function renderHabitCooldownEditor(habit) {
  return `${heading('开始冷静期')}<div class="plan-edit-heading"><strong>${escape(habit.title)}</strong><p class="form-help">从确认时起计时 24 小时。</p></div>
    ${field('事项名称（可选）', '<input name="cooldown-title" maxlength="120" placeholder="例如：正在考虑购买的物品" autofocus>')}
    ${footer('', '开始计时')}`;
}

export function renderHabitEntry({ habit, entry, notes, date, today, startSkipped = false }) {
  const statuses = habit.kind === 'reduce' ? [['reduce','已记录'],['skip','未记用量'],['rest','休息']]
    : [['standard','标准版'],['minimum','最小版'],['skip','未做'],['rest','休息']];
  statuses.push(['excused', '跳过本次']);
  const skipped = habitSkipped(entry) || (!entry && startSkipped);
  const status = skipped ? 'excused' : entry?.status || statuses[0][0];
  const cue = [habit.cue,habit.location,habit.context].filter(Boolean).map(escape).join(' · ');
  const remove = entry ? button('delete-record','撤销这次记录','','button-danger') : '';
  return `${heading('记录习惯')}<div class="plan-edit-heading"><strong>${escape(habit.title)}</strong>${cue ? `<p class="form-help">${cue}</p>` : ''}${habit.identity ? `<p class="form-help">${escape(habit.identity)}</p>` : ''}</div>
    ${field('日期',dateControl({name:'date',value:date,min:entry?.date || habit.startDate,max:entry?.date || (habit.endDate && habit.endDate < today ? habit.endDate : today),required:true,readOnly:Boolean(entry)}))}
    ${field('状态',`<select name="status">${options(statuses,status)}</select>`)}
    ${habit.unit || habit.kind === 'reduce' ? `<div data-habit-entry-amount ${skipped ? 'hidden' : ''}>
      ${field(`用量${habit.unit ? `（${escape(habit.unit)}）` : ''}`,`<input type="number" name="amount" min="0" max="100000" step="0.01" value="${entry?.amount ?? ''}" placeholder="0" ${skipped ? 'disabled' : ''}>`)}</div>` : ''}
    <div data-habit-skip-reason ${skipped ? '' : 'hidden'}>
      ${field('跳过原因（可选）', `<textarea name="skip-reason" rows="2" maxlength="${SKIP_REASON_LIMIT}" ${skipped ? '' : 'disabled'}>\n${escape(entry?.skip?.reason)}</textarea>`)}</div>
    ${field('随手记',textarea('notes',entry?.notes,2000))}
    ${notes.length ? field('关联一条速记',`<select name="note-id">${options([['','不关联'],...notes.map(({id,title,body})=>[id,title||body.slice(0,34)])],entry?.noteId||'')}</select>`) : ''}
    ${entry?.noteId && notes.some(({id})=>id===entry.noteId) ? button('edit-note','打开关联速记',`data-id="${escape(entry.noteId)}"`) : ''}${footer(remove,'保存记录')}`;
}

export function renderHabitReview({ review, date }) {
  return `${heading('周复盘')}<p class="form-help">${date} 开始的一周</p>${field('什么安排值得保留？',textarea('keep',review?.keep))}${field('下周想调整哪一件事？',textarea('adjust',review?.adjust))}${footer(review ? button('delete-record','删除复盘','','button-danger') : '')}`;
}
