export const workspaces = Object.freeze([
  { id: "general", name: "Общие", detail: "Свободный разговор и идеи", icon: "MessagesSquare" },
  { id: "dev", name: "Разработка", detail: "Код, GitHub и проекты", icon: "Terminal" },
  { id: "study", name: "Учёба", detail: "Разбор тем, конспекты и упражнения", icon: "GraduationCap" },
  { id: "personal", name: "Личное", detail: "Планы и повседневные вопросы", icon: "UserRound" },
]);
export const validWorkspace = value => workspaces.some(w => w.id === value);
export function workspaceId(value) { return validWorkspace(value) ? value : "general"; }
export function workspaceChats(chats, selected) { return chats.filter(c => workspaceId(c.workspace) === workspaceId(selected)); }
export function workspaceName(selected) { return workspaces.find(w => w.id === workspaceId(selected)).name; }
