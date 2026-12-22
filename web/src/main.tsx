import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { api } from './api.ts';
import { ProjectForm } from './film.tsx';
import { DeletedProjects } from './project.tsx';
import { makeSay } from './text.ts';
import './style.css';

const root = createRoot(document.getElementById('root')!), params = new URLSearchParams(location.search), wanted = params.get('project');
try {
  const projects = await api.projects(), id = projects.find(p => p.id === wanted)?.id ?? projects.find(p => p.id === 'alley')?.id ?? projects[0]?.id;
  if (id) root.render(<App key={id} id={id} first={id === wanted ? params.get('scene') : null} projects={projects} />);
  else {
    const say = makeSay(navigator.language.startsWith('zh') ? 'zh' : 'en');
    root.render(<main className="blank"><div className="start"><h1>Agentic Film Set</h1><p>{say('There is no project yet. Start one here, or ask your agent to.')}</p><ProjectForm say={say} /><DeletedProjects say={say} actor={{ kind: 'human', name: 'Solo', role: 'solo' }} /></div></main>);
    // An agent may have started one in the meantime.
    setInterval(() => { api.projects().then(p => { if (p.length) location.search = `?project=${p[0].id}`; }, () => {}); }, 3000);
  }
} catch (e) { root.render(<main className="blank"><p>{(e as Error).message}</p></main>); }
