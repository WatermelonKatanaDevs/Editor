(function() {
  const factories = window.EditorBuiltinFactories = window.EditorBuiltinFactories || {};
  const guideSections = [
    {
      category: 'Create and open projects',
      entries: [
        {name:'New Project', description:'Start from a built-in Node.js project (server, browser and terminal) or Static project (static site and browser).'},
        {name:'Open Local Project', description:'Open a project from a folder on your computer. Supported browsers can remember the selected folder for later sessions.'},
        {name:'Upload ZIP', description:'Import a project archive into a workspace. Large archives show import progress while their files are processed.'},
        {name:'Load Remote', description:'Open a project from a GitHub repository or an HTTP(S) project URL. GitHub sign-in lets you browse your repositories and choose a branch; public repositories can also be opened by URL.'},
        {name:'Recent Projects', description:'Return to recently opened workspaces from the Welcome screen, or clear the local recent-project cache.'}
      ]
    },
    {
      category: 'Workspace and file editing',
      entries: [
        {name:'Explorer', description:'Browse the project tree, open files, create files and folders, rename, move, copy, and delete entries, and use file context menus.'},
        {name:'Workspace Search', description:'Search text across project source files, group matches by file, and jump to the matching line and column.'},
        {name:'Editor Tabs and Groups', description:'Keep several files open, create tabs, move tabs between editor groups, split the workbench, and restore recently closed tabs.'},
        {name:'Code Editor', description:'Edit text and source files in the integrated Monaco editor, with file-specific editor and preview views.'},
        {name:'File Visibility', description:'Choose whether hidden files and node_modules appear in the Explorer. Source Control can also exclude node_modules.'}
      ]
    },
    {
      category: 'Previews and creative file formats',
      entries: [
        {name:'Web and document previews', description:'Preview HTML pages, Markdown, PDF documents, CSV data, SQLite databases, archives, WebAssembly, fonts, and raw or binary files.'},
        {name:'Image previews and editing', description:'View regular and animated images, image metadata, HDR images and icons. Open Piskel content in its sprite editor and save edits back to the project.'},
        {name:'Audio and video', description:'Preview audio and video files, open audio in AudioMass, and use the 8-bit music editor for supported music files.'},
        {name:'3D previews', description:'Inspect OBJ and other supported 3D model content in the built-in model preview.'}
      ]
    },
    {
      category: 'Run, debug, and browse',
      entries: [
        {name:'Run', description:'Start the current project using its configured run settings. Node.js and Static workspaces use the matching project runner.'},
        {name:'Run Configuration', description:'Set the project domain, path, root, static run file, or Node.js working directory and command.'},
        {name:'Browser', description:'Open a browser inside the workbench, manage browser tabs, run the project, and use fullscreen mode.'},
        {name:'Browser network and DevTools', description:'Inspect browser activity and configure search, proxy gateways, fallback proxy behavior, URL obscuring, XHR logging, tab restoration, and download behavior.'},
        {name:'Terminal', description:'Run Node.js, npm, and supported shell commands in the project environment.'},
        {name:'Run and Debug sidebar', description:'Inspect browser network endpoints and access available preview-deployment actions.'},
        {name:'Peer Server', description:'Run a project through the PeerJS-backed server and share its generated Preview URL with another browser.'}
      ]
    },
    {
      category: 'GitHub and source control',
      entries: [
        {name:'GitHub sign-in', description:'Connect a GitHub account to browse repositories and use GitHub-backed workspace features.'},
        {name:'Source Control', description:'Inspect workspace changes and diffs, select branches, commit and push changes, review commit history, restore a workspace, and resolve merge conflicts.'},
        {name:'GitHub Repository', description:'Manage the connected repository, including creating or renaming it and editing repository details such as its website, description, and topics.'},
        {name:'Local Git identity', description:'Set the author name and email used for local commits. This identity is separate from your GitHub sign-in.'},
        {name:'GitHub App access', description:'Install the Node Editor GitHub App when repository access is needed, and choose whether the GitHub login should be remembered on this device.'}
      ]
    },
    {
      category: 'Built-in creation tools',
      entries: [
        {name:'Blockbench', description:'Open the integrated 3D modeling tool.'},
        {name:'PhotoCraft Image Editor', description:'Open the integrated image editing workspace.'},
        {name:'SoundCraft DAW', description:'Open the integrated digital audio workstation.'},
        {name:'FilmCraft Video Editor', description:'Open the integrated video editing workspace.'},
        {name:'AI Asset Studio', description:'Generate images with registered image models, manage model downloads and browser caches, and save generated assets into the project.'},
        {name:'HTML Compilation', description:'Compile a workspace into a standalone HTML download when the standalone compiler is available.'}
      ]
    },
    {
      category: 'AI workspace',
      entries: [
        {name:'Project-aware AI assistant', description:'Use an AI agent with project context and tools for reading, searching, creating, editing, moving, copying, and deleting project files.'},
        {name:'Provider and model settings', description:'Configure available local or remote chat providers and models, and manage provider-specific settings.'},
        {name:'Permissions and tools', description:'Control which project and browser actions the assistant can use. Tool access is governed by the configured permissions.'},
        {name:'Local model cache', description:'For supported local AI models, inspect browser-cached model files and reuse completed downloads.'}
      ]
    },
    {
      category: 'Environment, export, and preferences',
      entries: [
        {name:'Environment Variables', description:'Define variables exposed as process.env to Node.js projects. Import variables, export a .env file, or save them with the project. Saving stores values in project files, so never save secrets in a shared repository.'},
        {name:'Save Project and Export ZIP', description:'Save workspace changes and export the project as a ZIP archive.'},
        {name:'Deployment configuration', description:'Configure the repository branch, commit, project path, peer-server option, or an external deployment URL where supported by the host.'},
        {name:'Editor Settings', description:'Configure auto-save on Run, terminal clearing, replace/delete confirmations, hidden files, node_modules visibility, closed-tab retention, media restoration, and Piskel auto-save.'},
        {name:'File Picker Settings', description:'Choose whether file dialogs appear inside the active tab or as an Editor overlay, and whether the workspace picker handles browser uploads and downloads.'},
        {name:'Browser Settings', description:'Configure the default tab, search engine, proxy gateways, fallback behavior, URL obscuring, browser-tab restoration, DevTools clearing, XHR logging, and automatic downloads.'}
      ]
    },
    {
      category: 'Extensions and embedding',
      entries: [
        {name:'Host-provided extensions', description:'An embedding page can load extensions and register custom editor pages through EditorExtensionAPI. The Editor provides workspace APIs, events, built-in tools, and shared theming for integrations.'},
        {name:'Integration boundaries', description:'Extensions are supplied by the page embedding the Editor; the Editor does not currently provide its own extension installation or removal marketplace.'}
      ]
    }
  ];

  function makeGuideSection(section, index) {
    const details = document.createElement('details');
    details.className = 'editor-guide-section';
    if (index === 0) details.open = true;
    const summary = document.createElement('summary');
    summary.textContent = section.category;
    details.appendChild(summary);
    const list = document.createElement('ul');
    list.className = 'editor-guide-list';
    for (const entry of section.entries) {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.className = 'editor-guide-feature';
      name.textContent = entry.name;
      const description = document.createElement('p');
      description.textContent = entry.description;
      item.append(name, description);
      list.appendChild(item);
    }
    details.appendChild(list);
    return details;
  }

  factories.guide = function() {
    function render(group) {
      const page = document.createElement('div');
      page.className = 'editor-guide-page';
      const header = document.createElement('header');
      header.className = 'editor-guide-header';
      const title = document.createElement('h2');
      title.textContent = 'Editor Guide';
      const subtitle = document.createElement('p');
      subtitle.textContent = 'A feature-by-feature guide to the workspace and its tools.';
      header.append(title, subtitle);
      page.appendChild(header);

      const intro = document.createElement('p');
      intro.className = 'editor-guide-intro';
      intro.textContent = 'Start with a project, edit its files, run it in the Browser, and save or publish your work. Expand a section below to explore the Editor.';
      page.appendChild(intro);

      const quickStart = document.createElement('section');
      quickStart.className = 'editor-guide-quick-start';
      const quickHeading = document.createElement('h3');
      quickHeading.textContent = 'Quick start';
      const quickSteps = document.createElement('ol');
      for (const step of [
        'Choose New Project, Upload ZIP, Load Remote, or open a local project.',
        'Use Explorer to open and edit files; use Search to find text across the workspace.',
        'Select Run or configure the project in Run Configuration, then inspect it in Browser.',
        'Save the project, export a ZIP, or use Source Control to commit and push changes.'
      ]) {
        const item = document.createElement('li');
        item.textContent = step;
        quickSteps.appendChild(item);
      }
      quickStart.append(quickHeading, quickSteps);
      page.appendChild(quickStart);
      for (let index = 0; index < guideSections.length; index++) {
        page.appendChild(makeGuideSection(guideSections[index], index));
      }
      group.viewBody.appendChild(page);
      return page;
    }
    return {title:'Editor Guide', render};
  };
})();