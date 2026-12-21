(function() {
  const factories = window.EditorBuiltinFactories = window.EditorBuiltinFactories || {};

  const GUIDE_SECTIONS = [
    {
      category: 'Create and open projects',
      entries: [
        {
          name: 'New Project',
          where: 'Use the New Project button in the top toolbar. The Projects chooser also appears when the Editor starts without an open workspace.',
          how: 'Choose a project template and give the workspace a name. After it loads, the Welcome tab shows the tools available for that workspace.',
          supports: 'The built-in Static template starts a static website workspace. The Node.js template starts a server workspace with a Browser and Terminal workflow.'
        },
        {
          name: 'Open Local Project',
          where: 'Click Upload ZIP in the top toolbar, then choose Folder or Files in the local import dialog. The Projects chooser has an Open Local Project action as well.',
          how: 'Choose a folder and grant the browser read/write permission when asked. The Editor imports the selected files into its workspace; supported browsers can remember a folder handle for later sessions.',
          supports: 'Folder handles allow direct read/write saving where the browser supports the File System Access API. The files picker is available as a fallback, but may not provide the same persistent folder access.'
        },
        {
          name: 'Upload ZIP',
          where: 'Click Upload ZIP in the top toolbar to open the local import dialog, then select ZIP File.',
          how: 'Choose an archive from your device, or drop a ZIP onto the import drop zone. The Editor extracts the project and creates a workspace; large imports display progress.',
          supports: 'ZIP archives are imported into the virtual workspace, where you can inspect, edit, run, and re-export their contents. The project name is derived from the archive name.'
        },
        {
          name: 'Load Remote',
          where: 'Click Load Remote in the top toolbar, or choose Open Remote Project from the Projects chooser.',
          how: 'For GitHub, sign in to browse repositories, select one, and choose a branch. To open a public repository or another hosted archive, paste its HTTP(S) project URL into the URL field.',
          supports: 'Public GitHub repositories can be opened without signing in. Signing in enables repository browsing and access to private repositories covered by your GitHub permissions. Remote project archives are imported into a normal editable workspace.'
        },
        {
          name: 'Recent Projects',
          where: 'Recent Projects appears in the Projects chooser shown when the Editor starts without an active workspace.',
          how: 'Select a recent entry to reopen its cached workspace. Projects opened from a local folder may also restore their remembered folder connection when permission is still available.',
          supports: 'The recent list uses local browser storage and cached project archives to help recover work between sessions. Clear Cache removes the locally cached project copies and recent-project records from this browser; it does not delete your remote GitHub repository.'
        }
      ]
    },
    {
      category: 'Workspace and file editing',
      entries: [
        {
          name: 'Explorer',
          where: 'Select the Explorer button at the top of the vertical Activity Bar on the left.',
          how: 'Expand folders, then select a file to open it in the workbench. Right-click a file or folder for its context menu; use the available actions to create, rename, move, copy, or delete items. You can also drag files into the workbench.',
          supports: 'The tree represents the active project filesystem. Folder expansion state is remembered with the workspace layout, and hidden files or node_modules visibility can be changed in Settings.'
        },
        {
          name: 'Workspace Search',
          where: 'Select the magnifying-glass Search icon in the left Activity Bar.',
          how: 'Enter a search term in the sidebar field. Results update as you type; press Enter to run the search immediately. Select a result to open the file at the matching line and column.',
          supports: 'Search is case-insensitive and scans recognized text files, grouping matches by file. It can return up to 2,000 matches per search; binary files and unrecognized file types are skipped.'
        },
        {
          name: 'Editor Tabs and Groups',
          where: 'Open files from Explorer to create tabs along the top of the workbench. Use the + button at the end of a tab strip to open a Welcome tab with built-in tools.',
          how: 'Select a tab to switch files and use its × to close it. Drag tabs to reorder them or move them into another group. Create a named group from a Welcome tab with Create Group, or use Ctrl+G; Ctrl+Shift+T restores a recently closed tab.',
          supports: 'Multiple tabs and split workbench groups can stay open at once. Tab order, group arrangement, and active tabs are saved with the workspace layout. Recently closed tabs can retain live editor or preview state until their retention period expires.'
        },
        {
          name: 'Code Editor',
          where: 'Select a text or source file in Explorer. The file opens in the central workbench, using the integrated Monaco editor when an editable text view is available.',
          how: 'Edit directly in the file tab. Use the view selector above the content to switch between Edit and any file-specific preview views. Save through Save Project in the top toolbar, or use Ctrl+S.',
          supports: 'Monaco provides syntax-aware editing for many languages and file types, including JavaScript, TypeScript, HTML, CSS, JSON, Markdown, Python, C/C++, Rust, Go, GLSL, and WGSL. Language services and advanced assistance vary by language.'
        },
        {
          name: 'File Visibility',
          where: 'Open Settings using the gear icon near the bottom of the left Activity Bar. Look in the Workspace section.',
          how: 'Enable Show hidden files and folders to reveal dotfiles, or enable Hide node_modules in the Explorer to collapse dependency folders from the visible tree. The Git section has a separate option to exclude node_modules from Source Control.',
          supports: 'These controls change what the Explorer displays and what Source Control considers; hiding a folder in the tree does not delete it from the project. Excluding node_modules affects Git status handling, not the project runtime.'
        }
      ]
    },
    {
      category: 'Previews and creative file formats',
      entries: [
        {
          name: 'Web and document previews',
          where: 'Select a matching file in Explorer. Its preview opens in the workbench; when several views are available, use the view buttons above the file content.',
          how: 'Open HTML in the preview to inspect the page, Markdown to read its rendered version, and documents or data files in their matching viewer. Use the view selector to return to Edit or choose another available view.',
          supports: 'Built-in providers include HTML, Markdown, PDF, CSV/delimited text, SQLite databases, archives, WebAssembly inspection, fonts, and raw/binary views. Archive previews can inspect contents and expose a 3D viewer when a supported model is found inside.'
        },
        {
          name: 'Image previews and editing',
          where: 'Select an image in Explorer. Use the file view selector for Preview or Raw; supported animated images and Piskel files register their own editing views.',
          how: 'Use Preview to inspect the image and Raw to inspect its underlying representation. Open a .piskel file in the Piskel editor to edit its sprite, or choose Animation Editor for a supported animated image to work with its frames and timeline.',
          supports: 'Image tools include image metadata inspection, regular and animated image previews, HDR and icon formats, Piskel sprite editing, and animated-image frame editing. The animation editor supports frame ordering, per-frame duration, playback speed, loop settings, and export options.'
        },
        {
          name: 'Audio and video',
          where: 'Select an audio or video file in Explorer. Use the view selector to choose Player, Edit Tags, Edit Audio, or 8-Bit when that file has the corresponding view.',
          how: 'Use Player to play, seek, and change playback speed. For supported MP3 or WAV files, open Edit Tags to change embedded metadata and album artwork. Open Edit Audio for the AudioMass editor; WAV files can also expose the 8-Bit music editor.',
          supports: 'Audio preview includes playback and tag editing for supported formats; AudioMass provides a dedicated audio-editing surface. Video preview includes seeking, playback speed, fullscreen, and Picture-in-Picture when the browser supports it.'
        },
        {
          name: '3D previews',
          where: 'Select a supported 3D model file in Explorer, or open an archive preview that contains a model and choose its 3D Viewer view.',
          how: 'Use the viewer controls to orbit, pan, and zoom around the scene. When the model contains animations, choose an animation and use the playback, speed, and timeline controls. The viewer can also accept additional files for models with external assets.',
          supports: 'The model viewer inspects supported 3D scenes, objects, materials, and animation clips. Model support depends on the file format and available referenced assets; archives may offer a 3D view when a model package can be resolved.'
        }
      ]
    },
    {
      category: 'Run, debug, and browse',
      entries: [
        {
          name: 'Run',
          where: 'Click Run in the top toolbar, use F5 or Ctrl+Enter, or use Run in the Run and Debug sidebar.',
          how: 'The Editor reads the current Run Configuration, starts the matching Static or Node.js runtime, and opens the project in its Browser preview. For Node.js projects, the configured command must start a listening server.',
          supports: 'Static projects serve the configured run file from the project filesystem. Node.js projects use the browser-based Node runtime, configured working directory, environment variables, and Node command.'
        },
        {
          name: 'Run Configuration',
          where: 'Click Run Config in the top toolbar, or choose Run Configuration from a Welcome tab.',
          how: 'Choose Static Files or Node Server, then set the domain, path, and project root. Static projects use Run file; Node projects use Working directory and Node command. Use Detect to inspect the workspace, Save to persist the configuration, or Run to start it.',
          supports: 'The configuration controls the preview URL and which files or server process are exposed. Its Browser Network Endpoints section shows the active network routes, including the project runtime endpoint.'
        },
        {
          name: 'Browser',
          where: 'Open a Welcome tab with the + button in a workbench tab strip, then select Browser. Running a project also opens or reuses its Browser preview.',
          how: 'Enter a URL or search phrase in the address bar, then use Back, Forward, Reload, and Home to navigate. Use the tab strip and New Tab button to keep several pages open (Ctrl+T creates a Browser tab), and use the bookmark star and bookmarks bar to save frequently used pages. The toolbar also opens Downloads, Browsing History, Settings, and fullscreen mode.',
          supports: 'The embedded browser has its own tabs, history, bookmarks, downloads panel, and configurable home page. Open DevTools from the toolbar to inspect the page; browser tabs and settings can be restored between sessions when restoration is enabled.'
        },
        {
          name: 'Browser network and DevTools',
          where: 'Open the Browser workbench tab and use its built-in developer tools and browser settings. The network endpoint list is also available from Run and Debug or Run Configuration.',
          how: 'Click the terminal-shaped DevTools button in the Browser toolbar to show or hide DevTools; right-click that button to switch its dock between the side and bottom. Use the Console and Network panels to inspect page output and requests. Open the gear-shaped Browser Settings dialog to configure proxy gateways, search, logging, and downloads.',
          supports: 'The browser uses an endpoint chain that can include the project runtime, direct network access, and configured proxy gateways. DevTools provides Console and Network inspection; Browser Settings control the primary/fallback proxy, proxied-URL obscuring, tab restoration, download retention or automatic downloads, and XMLHttpRequest logging.'
        },
        {
          name: 'Terminal',
          where: 'Open a Welcome tab with the workbench + button and select Terminal. The Editor can also open a Terminal automatically for a Node.js project.',
          how: 'Enter a command at the prompt and press Enter or use Send. Use it to inspect the project, run Node or npm commands, and view output from the active Node runtime.',
          supports: 'This is a browser-based project terminal, not a shell on your computer. It supports the virtual Node runtime and commands implemented by the emulator, including common navigation and file commands, node, and npm.'
        },
        {
          name: 'Run and Debug sidebar',
          where: 'Select the Run and Debug activity icon in the left Activity Bar.',
          how: 'Use Run to start the configured project and Refresh to reload endpoint and deployment information. Expand Preview Deployment to choose its mode, repository branch and commit, deployment path, and optional peer-server or external URL settings; save the configuration when finished.',
          supports: 'The sidebar displays Browser Network Endpoints and their enabled state, plus deployment settings such as Editor or Third Party mode, branch, commit, deployment path, peer-server use, external URL, and deployment hook.'
        },
        {
          name: 'Peer Server',
          where: 'Open a Welcome tab from the workbench + button and select Peer Server.',
          how: 'Set a Peer Layer, Project Domain, and Page Path, then select Run Peer Server. Copy the generated Preview URL for another browser to open; use Stop when the session is finished.',
          supports: 'Peer Server exposes the running project through a PeerJS-backed route. Browsers using the same peer layer can connect to the shared project page; the layer and page path are saved for the workspace.'
        }
      ]
    },
    {
      category: 'GitHub and source control',
      entries: [
        {
          name: 'GitHub sign-in',
          where: 'Open Profile from the person icon near the bottom of the left Activity Bar. The GitHub section contains the sign-in control.',
          how: 'Select Sign in with GitHub and complete the authorization flow. Return to the Editor after authorization; the Profile panel shows the connected account and repository access status.',
          supports: 'GitHub sign-in enables repository browsing and authenticated repository operations. Access to private repositories and pushing changes also depends on the permissions granted to the Node Editor GitHub App.'
        },
        {
          name: 'Source Control',
          where: 'Select the branching Source Control icon in the left Activity Bar.',
          how: 'Sign in to GitHub if prompted, then select a repository and branch. Review the Changes list and select a file to inspect its diff. Enter a commit message and choose Commit & Push to publish the workspace changes; use History to inspect previous commits.',
          supports: 'Source Control tracks added, modified, and deleted files, displays read-only diffs, supports branch selection, commit history, repository creation, submodules, and merge-conflict resolution. Local Git repositories also expose local status and commit workflows.'
        },
        {
          name: 'GitHub Repository',
          where: 'Open a Welcome tab from the workbench + button and select GitHub Repository.',
          how: 'With a GitHub repository connected, edit the repository name, website, description, or comma-separated topics. Use Reload to refresh the current metadata and Save to write changes to GitHub.',
          supports: 'The panel edits repository metadata and can rename the connected repository. It requires an authenticated GitHub account with permission to modify that repository.'
        },
        {
          name: 'Local Git identity',
          where: 'Open Profile from the person icon near the bottom of the left Activity Bar. Find the Local Git Identity section at the top.',
          how: 'Enter the commit author name and email. The values are saved in this browser and used by local Git commits; review them before making commits from a different device or browser profile.',
          supports: 'This identity supplies Git author metadata and is separate from signing in to GitHub. When GitHub profile information is available, the Editor can use it to prefill empty identity fields.'
        },
        {
          name: 'GitHub App access',
          where: 'Open Profile and look in the GitHub section. The panel shows whether the Node Editor GitHub App is installed.',
          how: 'Choose Install Node Editor GitHub App and complete the GitHub installation flow, selecting the repositories to grant access to. Enable Remember GitHub login on this device only when you want the access token kept in persistent local storage.',
          supports: 'The GitHub App grants the Editor the repository permissions needed for authenticated operations. Remember GitHub login controls token persistence in this browser; it does not replace the App installation or its repository permissions.'
        }
      ]
    },
    {
      category: 'Built-in creation tools',
      entries: [
        {
          name: 'Blockbench',
          where: 'Open a Welcome tab using the workbench + button, then choose Blockbench in the Creative tools group.',
          how: 'Use Blockbench’s own modeling interface to create or edit a 3D project. Import the model or assets you need, work with the modeling and animation tools, then export or save the result for use in your workspace.',
          supports: 'Blockbench is the integrated 3D modeling workspace. Its detailed format and export options are provided by Blockbench itself and depend on the project type and installed tool version.'
        },
        {
          name: 'PhotoCraft Image Editor',
          where: 'Open a Welcome tab using the workbench + button, then choose PhotoCraft Image Editor in the Creative tools group.',
          how: 'Use PhotoCraft’s image-editing interface to import an image, make changes, and save or export the result. Its Editor integration can browse project files, open assets, and write saved files back into the active workspace; successful writes update the Explorer and mark the project as changed.',
          supports: 'PhotoCraft runs as an integrated image editor and uses the Editor workspace picker to read and write project assets. The available editing operations and file formats are determined by the PhotoCraft application.'
        },
        {
          name: 'SoundCraft DAW',
          where: 'Open a Welcome tab using the workbench + button, then choose SoundCraft DAW in the Creative tools group.',
          how: 'Use SoundCraft’s DAW interface to create or edit an audio project, then use its own save/export workflow. Its Editor integration can browse project files, open assets, and write saved files back into the active workspace; successful writes update the Explorer and mark the project as changed.',
          supports: 'SoundCraft runs as an integrated digital audio workstation and uses the Editor workspace picker to read and write project assets. Its available tracks, instruments, effects, and export formats are determined by the SoundCraft application.'
        },
        {
          name: 'FilmCraft Video Editor',
          where: 'Open a Welcome tab using the workbench + button, then choose FilmCraft Video Editor in the Creative tools group.',
          how: 'Open media using Open File, assemble and edit the video in FilmCraft, then use its save or export controls to produce an output file. Choose a project or export destination when prompted.',
          supports: 'FilmCraft provides a dedicated video-editing workspace and file import/export flow. The available media formats and editing operations depend on the integrated FilmCraft tool.'
        },
        {
          name: 'AI Asset Studio',
          where: 'Open a Welcome tab using the workbench + button and select AI Studio in the AI group.',
          how: 'Choose an image model, select Load model, and wait for the model to become ready. Enter a positive prompt and, when available, a negative prompt; adjust the model-specific Settings and select Generate. Drag a result into Explorer or use Save As; use the Gallery to revisit saved generations.',
          supports: 'The studio uses registered image-generation providers and model-specific controls. It reports loading and generation progress, manages browser-cached model files, and can save generated images and prompt metadata to the project gallery. Model capabilities depend on the selected provider.'
        },
        {
          name: 'HTML Compilation',
          where: 'Open a Welcome tab using the workbench + button and select HTML Compilation in the Configuration group.',
          how: 'Choose whether to minify HTML, CSS, and JavaScript, whether to use compact raw archive encoding, and the ZIP compression level. Then select Compile Page and follow the status messages while the workspace is packaged into the standalone download.',
          supports: 'The tool creates a downloadable standalone HTML page when the standalone compiler is available. It can minify supported project files and choose standard or maximum ZIP compression; deployment settings can identify a GitHub branch, commit, path, and peer-server option. Compilation creates a file—it does not itself publish that file to an external host.'
        }
      ]
    },
    {
      category: 'AI workspace',
      entries: [
        {
          name: 'Project-aware AI assistant',
          where: 'Open a Welcome tab with the workbench + button and select AI Chat in the AI group. The Ctrl+Shift+A shortcut also opens AI Chat.',
          how: 'Choose a provider/model and load a local model when required. Enter a request in the composer; use the attachment button to add supported project or device files. Review the assistant response and any proposed tool activity before accepting permission requests.',
          supports: 'The agent can inspect and search project files, open the active editor, create or modify files, run supported project commands, read runtime output, and interact with the embedded Browser. Which actions it can perform depends on enabled tools and permissions.'
        },
        {
          name: 'Provider and model settings',
          where: 'Open AI Chat and select the Settings control in its header to open the AI Settings dialog. The Models tab lists configured models; the chat’s model selector is the quick way to switch between them.',
          how: 'In the Models tab, choose Use to activate a model or Edit to change it. Use Add remote model to choose a provider and API format, enter its endpoint, model ID, and API key, and set the model’s tool-calling, reasoning, and attachment capabilities. Use Browse models when the provider exposes a model list; use Add local model for a supported Hugging Face model ID.',
          supports: 'AI Settings also includes Context and Analytics tabs, model import/export, and per-model capability flags for tool calling, reasoning, text/document attachments, and image input. Exporting model settings can include API keys in plain text when Preserve API keys in export is enabled, so treat exported JSON as sensitive.'
        },
        {
          name: 'Permissions and tools',
          where: 'Open AI Chat Settings and look in the Permissions panel beside the Models list. For each permission category, choose Always allow, Ask each time, or Never allow; use Reset permissions to restore defaults. A permission prompt can also appear when a tool needs approval during a chat.',
          how: 'Enable only the tool categories needed for the task. When a permission dialog appears, inspect the requested tool and its arguments before allowing it; deny requests that are not appropriate for the current task.',
          supports: 'Permission categories cover reading and searching files, creating/modifying/deleting project files, editor actions, commands and scripts, project running, Browser operations, network access, and GitHub access. Some tools can change workspace files or remote repositories, so choose the narrowest setting that suits the task.'
        },
        {
          name: 'Local model cache',
          where: 'Open AI Chat Settings and select the Cache tab to inspect browser-cached model files and storage information. To add a model, use Models → Add local model; after selecting it in the chat, use Load model to download and prepare it.',
          how: 'Load a supported local model to download its required files. The Cache tab lists completed model files and storage usage, and can request persistent browser storage where supported. Reusing a cached model avoids downloading the same files again.',
          supports: 'Local model files are cached in browser storage, with cache size and persistence information where the browser exposes it. Available models and their text, image, audio, or tool-calling capabilities depend on the selected model and the local runtime.'
        }
      ]
    },
    {
      category: 'Environment, export, and preferences',
      entries: [
        {
          name: 'Environment Variables',
          where: 'Open a Welcome tab from the workbench + button and select Environment Variables in the Configuration group.',
          how: 'Add or edit variable names and values in the panel. Use its import and export actions to move variable sets between files. Enable the save-to-project option only when you intentionally want the variables written into the workspace.',
          supports: 'Variables are exposed as process.env to Node.js projects. Project persistence writes values under .editor/process.env; otherwise values are kept in browser-local storage for the workspace. Do not save API keys or other secrets into a shared repository.'
        },
        {
          name: 'Save Project and Export ZIP',
          where: 'Use Save Project or Export ZIP in the top toolbar. Ctrl+S saves the project; Ctrl+E exports it as an archive.',
          how: 'Choose Save Project to write changes back to a connected local folder when permission is available. If the project cannot be saved directly, the Editor offers a ZIP download. Choose Export ZIP whenever you need a portable archive copy.',
          supports: 'Save Project preserves the current workspace in its available storage destination. Export ZIP packages the workspace files into a downloadable archive; browser-cached project copies and recent-project metadata can also help restore work in a later session.'
        },
        {
          name: 'Deployment configuration',
          where: 'Open Run and Debug from the left Activity Bar and expand Preview Deployment. Related standalone-page settings are also available in the HTML Compilation tab.',
          how: 'Choose Editor or Third Party deployment mode, then set the repository branch, commit, and deployment path. Configure a peer-server option, external URL, or deployment hook when your host uses them, then save the configuration.',
          supports: 'The settings describe where and how a preview should be published. The Editor stores its deployment configuration in .editor/deployment.json; actual publishing depends on the selected deployment integration or external host.'
        },
        {
          name: 'Editor Settings',
          where: 'Select the gear icon near the bottom of the left Activity Bar.',
          how: 'Open each section and change its checkboxes, fields, or selectors. Changes are applied by the setting control and saved by the Editor. Reopen Settings to review the current values.',
          supports: 'Settings cover save-before-run and terminal behavior, workspace replace/delete confirmations, hidden files and node_modules visibility, Source Control exclusions, recently closed tabs and media restoration, Piskel auto-save, file-picker behavior, and Browser preferences.'
        },
        {
          name: 'File Picker Settings',
          where: 'Open Settings from the left Activity Bar and scroll to the File Picker section.',
          how: 'Choose Contained to keep the workspace picker inside the active editor tab, or Overlay to place it over the Editor. Toggle Use in Browser to decide whether the workspace picker handles browser uploads and downloads.',
          supports: 'These preferences control the shared Editor workspace picker used by supported file-open, attachment, upload, and download workflows. Turning off Use in Browser leaves the Browser’s own upload/download behavior in place.'
        },
        {
          name: 'Browser Settings',
          where: 'Open Settings from the left Activity Bar and use its Browser section, or open the Browser’s own Settings dialog.',
          how: 'Set the default tab and search engine, configure primary and fallback proxy URLs, then choose whether to use the fallback and obscure proxied URLs. Adjust tab restoration, DevTools clearing, XHR logging, and automatic downloads to suit your workflow.',
          supports: 'Browser preferences control the embedded Browser’s startup page, search provider, proxy routing, URL display, restored tabs, developer-console behavior, request logging, and file downloads. Proxy availability depends on the configured gateway.'
        }
      ]
    },
    {
      category: 'Extensions and embedding',
      entries: [
        {
          name: 'Host-provided extensions',
          where: 'Select Extensions from the left Activity Bar. Available extensions are listed there when the page embedding the Editor has registered them.',
          how: 'Select an extension card to launch it. If the list is empty, the current host page has not supplied any extensions; there is no in-editor marketplace from which to install one.',
          supports: 'Extensions can provide custom editor pages and AI tools, and can use the exposed Editor integration APIs. Their availability and behavior are determined by the embedding page.'
        },
        {
          name: 'Embedding and integration API',
          where: 'This is for developers embedding the Editor in another page, rather than an end-user panel. The integration point is EditorExtensionAPI, available to the embedding page.',
          how: 'Load and register an extension from the host page, then use its registration handle to update or unregister it. Extensions can register an open handler and optional AI tools/hooks; use the documented workspace APIs and editor events for integration.',
          supports: 'The API exposes workspace access, events, built-in tools, and shared theming for host integrations. The Editor does not currently manage extension installation or removal through its own marketplace.'
        }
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
      item.className = 'editor-guide-entry';

      const name = document.createElement('strong');
      name.className = 'editor-guide-feature';
      name.textContent = entry.name;
      item.appendChild(name);

      for (const [label, key] of [['Find it', 'where'], ['How to use it', 'how'], ['What it supports', 'supports']]) {
        const row = document.createElement('div');
        row.className = 'editor-guide-detail';
        const detailLabel = document.createElement('span');
        detailLabel.className = 'editor-guide-detail-label';
        detailLabel.textContent = label;
        const value = document.createElement('p');
        value.textContent = entry[key];
        row.append(detailLabel, value);
        item.appendChild(row);
      }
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
      subtitle.textContent = 'Practical instructions for finding, opening, using, and understanding the Editor\'s tools.';
      header.append(title, subtitle);
      page.appendChild(header);

      const intro = document.createElement('p');
      intro.className = 'editor-guide-intro';
      intro.textContent = 'Each feature explains where to find it, how to use it, and what it supports. Expand a section to see its entries.';
      page.appendChild(intro);

      const quickStart = document.createElement('section');
      quickStart.className = 'editor-guide-quick-start';
      const quickHeading = document.createElement('h3');
      quickHeading.textContent = 'Quick start';
      const quickSteps = document.createElement('ol');
      for (const step of [
        'Create a workspace with New Project, or import one with Upload ZIP, Open Local Project, or Load Remote.',
        'Open Explorer to browse files. Select a file to edit it, or use Search to find text across the workspace.',
        'Open Run Configuration to check the project type and entry point, then select Run to launch the Browser preview.',
        'Save Project to keep working from the same location, or Export ZIP to create a portable archive. Use Source Control to commit and push GitHub changes.'
      ]) {
        const item = document.createElement('li');
        item.textContent = step;
        quickSteps.appendChild(item);
      }
      quickStart.append(quickHeading, quickSteps);
      page.appendChild(quickStart);

      for (let index = 0; index < GUIDE_SECTIONS.length; index++) {
        page.appendChild(makeGuideSection(GUIDE_SECTIONS[index], index));
      }

      group.viewBody.appendChild(page);
      return page;
    }

    return {title:'Editor Guide', render};
  };
})();
