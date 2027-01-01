import { NOTE_BODY_LIMIT, NOTE_GROUP_NAME_LIMIT } from './plan-records.mjs?v=3f23bc6c1164';

export const ALL_NOTES = 'all';
export const UNGROUPED_NOTES = 'ungrouped';

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

const icon = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const calendarFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });

function groupOrder(groups) {
  return groups.filter((group) => !group.deleted).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

function groupButton(group, label, current) {
  return `<button type="button" class="filter-chip notes-chip" data-action="filter-notes" data-group="${escape(group)}" aria-pressed="${group === current}">${escape(label)}</button>`;
}

function notesButton(action, text, symbol, dataId = '') {
  return `<button type="button" class="button button-secondary notes-button" data-action="${action}"${dataId ? ` data-id="${escape(dataId)}"` : ''}>${symbol ? icon(symbol) : ''}${text}</button>`;
}

function noteCard(note, group, showGroup) {
  const date = new Date(`${note.date}T12:00:00`);
  const dateText = Number.isFinite(date.getTime()) ? calendarFormat.format(date) : note.date;
  const preview = note.body.trimStart();
  return `<li><button type="button" class="note-card" data-action="edit-note" data-id="${escape(note.id)}">
    <span class="note-card-date"><time datetime="${escape(note.date)}">${escape(dateText)}</time>${showGroup && group ? `<span class="note-card-group">${escape(group.name)}</span>` : ''}</span>
    ${note.title ? `<strong class="note-card-title">${escape(note.title)}</strong>` : ''}
    <span class="note-card-preview">${escape(preview.length > 480 ? `${preview.slice(0, 480)}…` : preview)}</span>
  </button></li>`;
}

export function renderNotes({ notes = [], groups = [], selectedGroup = ALL_NOTES, query = '' } = {}) {
  const orderedGroups = groupOrder(groups);
  const byId = new Map(orderedGroups.map((group) => [group.id, group]));
  const activeGroup = byId.has(selectedGroup) || selectedGroup === UNGROUPED_NOTES ? selectedGroup : ALL_NOTES;
  const group = byId.get(activeGroup);
  const search = query.trim().toLocaleLowerCase('zh-CN');
  const visible = notes.filter((note) => {
    const groupId = byId.has(note.groupId) ? note.groupId : UNGROUPED_NOTES;
    return !note.deleted && (activeGroup === ALL_NOTES || activeGroup === groupId)
      && (!search || `${note.title || ''}\n${note.body}`.toLocaleLowerCase('zh-CN').includes(search));
  }).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);

  return `<section class="notes-view" aria-label="速记">
    <div class="notes-controls">
      <label class="notes-search"><span class="visually-hidden">搜索速记</span><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="5.7"/><path d="m15 15 4.5 4.5"/></svg><input id="notes-search" type="search" value="${escape(query)}" placeholder="搜索标题或正文" autocomplete="off"></label>
      <div class="notes-controls-actions">${notesButton('new-note-group', '新建分组', 'plus')}${group ? notesButton('edit-note-group', '编辑分组', '', group.id) : ''}</div>
    </div>
    <div class="notes-groups" role="group" aria-label="按分组筛选速记">
      ${groupButton(ALL_NOTES, '全部', activeGroup)}${groupButton(UNGROUPED_NOTES, '未分组', activeGroup)}
      ${orderedGroups.map((item) => groupButton(item.id, item.name, activeGroup)).join('')}
    </div>
    <div class="notes-results">${visible.length ? `<ul class="notes-list" aria-label="速记列表">${visible.map((note) => noteCard(note, byId.get(note.groupId), !group)).join('')}</ul>`
      : `<div class="list-empty notes-empty">${icon('notes')}<strong>${search ? '没有匹配的速记' : group ? '这个分组还没有速记' : '还没有速记'}</strong>${search ? '<p>试试其他关键词。</p>' : notesButton('new-note', '写一条速记', 'plus')}</div>`}</div>
  </section>`;
}

function editorHeading(label) {
  return `<div class="dialog-heading"><h2>${label}</h2><button type="button" class="icon-button" data-action="close-editor" aria-label="关闭">${icon('close')}</button></div>`;
}

function editorFooter(canDelete) {
  return `<p class="form-error" role="alert" hidden></p><div class="dialog-actions">
    ${canDelete ? '<button class="button button-danger" type="button" data-action="delete-record">删除</button>' : ''}
    <button class="button button-secondary" type="button" data-action="close-editor">取消</button>
    <button class="button button-primary" type="submit">保存</button>
  </div>`;
}

export function renderNoteEditor({ note, groups = [], date, selectedGroup }) {
  const sortedGroups = groupOrder(groups);
  const groupId = note ? note.groupId : selectedGroup;
  return `${editorHeading(note ? '编辑速记' : '新建速记')}
    <label class="form-field"><span>标题（可选）</span><input name="title" maxlength="160" value="${escape(note?.title)}" placeholder="给这条速记起个名字" autocomplete="off"></label>
    <label class="form-field notes-body-field"><span>正文</span><textarea class="note-editor-body" name="body" rows="9" maxlength="${NOTE_BODY_LIMIT}" placeholder="写日记、记一句话，或记下突然想到的事" required ${note ? '' : 'autofocus'}>\n${escape(note?.body)}</textarea></label>
    <div class="form-grid notes-editor-details">
      <label class="form-field"><span>日期</span><span class="note-date-control">
        <input type="date" name="date" value="${escape(note?.date || date)}" required>${icon('calendar')}
      </span></label>
      <label class="form-field"><span>分组</span><select name="group-id"><option value="">未分组</option>${sortedGroups.map((group) => `<option value="${escape(group.id)}" ${group.id === groupId ? 'selected' : ''}>${escape(group.name)}</option>`).join('')}</select></label>
    </div>${editorFooter(Boolean(note))}`;
}

export function renderNoteGroupEditor(group) {
  return `${editorHeading(group ? '编辑分组' : '新建分组')}
    <label class="form-field"><span>分组名称</span><input name="name" maxlength="${NOTE_GROUP_NAME_LIMIT}" value="${escape(group?.name)}" placeholder="例如：日记、好句摘录" autocomplete="off" required autofocus></label>
    ${group ? '<p class="form-help">删除分组后，组内的速记会归到「未分组」。</p>' : ''}
    ${editorFooter(Boolean(group))}`;
}
