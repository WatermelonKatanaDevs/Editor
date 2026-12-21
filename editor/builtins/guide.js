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



  const FAQ_SECTIONS = [
  {
    "category": "Getting started and projects",
    "entries": [
      [
        "What is the difference between a Static project and a Node.js project?",
        "A Static project serves files such as HTML, CSS, JavaScript, images, and other assets directly. A Node.js project starts a server process with the configured Node command, so it can use server-side packages and APIs supported by the Editor runtime. Choose the template that matches how the application is built."
      ],
      [
        "How do I open a project from my computer?",
        "Use Upload ZIP in the top toolbar and choose the local Folder or Files option. Select the project folder or its files, then grant the browser the requested access. In browsers that support persistent folder handles, the Editor can retain access for later saving."
      ],
      [
        "Can I open a project without zipping it first?",
        "Yes. Use the local Folder or Files picker from Upload ZIP. ZIP is only one import method; you can select project files directly, or open a folder when your browser supports it."
      ],
      [
        "How do I import a ZIP project?",
        "Choose Upload ZIP from the top toolbar, select ZIP File, and pick the archive. The Editor extracts its contents into the workspace. If the archive contains a containing folder, check the Explorer tree to find the actual project root."
      ],
      [
        "Can I open a GitHub repository without signing in?",
        "Public repositories can be opened by providing their repository or archive URL through Load Remote. Signing in is needed for repository browsing and access to private repositories that your account is allowed to read."
      ],
      [
        "Why can't I see one of my GitHub repositories?",
        "Confirm that you signed in with the GitHub account that owns or has access to the repository. Also check that the Node Editor GitHub App is installed for that repository, if the operation requires App access. Private repositories that have not been granted to the App will not be available to the integration."
      ],
      [
        "Where did my recent projects go?",
        "Recent Projects is shown in the Projects chooser when no workspace is active. The list is stored in this browser, so it may differ between browsers, devices, and browser profiles. Clearing site data or using Clear Cache can remove local project history."
      ],
      [
        "Does Clear Cache delete my GitHub repository?",
        "No. Clear Cache removes local cached project copies and recent-project records in this browser. It does not delete a remote GitHub repository. Always distinguish local browser data from remote repository data."
      ],
      [
        "Can I work on multiple projects at once?",
        "You can keep multiple workbench tabs and groups open within the active Editor workspace. To switch to a different project, use the project-opening controls; the currently open workspace is the filesystem shared by its tabs and tools."
      ],
      [
        "Why is a loaded project read-only?",
        "Some remote or shared workspaces are opened without ownership or write permission. The Editor can still let you inspect files and run previews, but write operations may be disabled. Connect a repository you own or open an editable local copy to make changes."
      ]
    ]
  },
  {
    "category": "Files, editing, and tabs",
    "entries": [
      [
        "How do I create a new file or folder?",
        "Open Explorer on the left Activity Bar. Use the Explorer controls or right-click a folder or empty tree area to open the context menu, then choose the create action. The new item is created in the selected folder or workspace root."
      ],
      [
        "How do I rename or move a file?",
        "In Explorer, right-click the file or folder and choose Rename or Move. You can also use the context-menu copy and delete actions to reorganize content. Check import/export and project permissions if an operation is disabled."
      ],
      [
        "Why don't hidden files appear in Explorer?",
        "Open Settings from the gear icon near the bottom of the Activity Bar, then enable Show hidden files and folders in Workspace. Dotfiles such as .editor and configuration files are otherwise easy to overlook."
      ],
      [
        "How do I find text inside my project?",
        "Select Search (the magnifying glass) in the left Activity Bar. Enter a phrase; matches are grouped by file. Select a result to open the corresponding file at the matching line and column."
      ],
      [
        "Does project search look inside images or other binary files?",
        "No. Workspace Search scans recognized text files and skips binary or unrecognized formats. It is case-insensitive and limits the result set to 2,000 matches."
      ],
      [
        "How do I split the editor into two groups?",
        "Drag a workbench tab toward an edge of the workbench and drop it in the highlighted split zone, or move it into an existing group. You can continue dragging tabs between groups and resize the split divider."
      ],
      [
        "How do I restore a tab I accidentally closed?",
        "Use Ctrl+Shift+T to reopen a recently closed tab. How long closed tabs remain available is controlled by Settings → Recently Closed Tabs; some live previews may also resume if their state was retained."
      ],
      [
        "Why did a preview or editor tab reset after I reopened it?",
        "A tab can only restore its previous live state while it remains in the recently-closed retention window and its backing data is still available. Check Settings → Recently Closed Tabs and the Resume media option. Some previews recreate their view when reopened."
      ],
      [
        "How do I save a file?",
        "Use Ctrl+S or Save Project in the top toolbar. For a local folder connection with write permission, changes can be written back to that folder. Otherwise, use the offered download or Export ZIP workflow to keep a copy."
      ],
      [
        "Why does a file look different in Preview and Edit?",
        "Preview is a rendered or specialized view of the file, while Edit shows its source text where an editor is available. Use the view buttons above the file content to switch between the views; not every file type has both."
      ],
      [
        "Can I edit files inside node_modules?",
        "The folder may be hidden by default. Change Hide node_modules in Settings → Workspace to show it. Excluding node_modules from Source Control is a separate option and does not remove the files from your project."
      ]
    ]
  },
  {
    "category": "Running projects and terminal",
    "entries": [
      [
        "How do I run my project?",
        "Select Run in the top toolbar, press F5 or Ctrl+Enter, or use Run in the Run and Debug sidebar. The Editor reads Run Configuration, starts the selected runtime, and opens the project in the embedded Browser."
      ],
      [
        "Why does Run open a blank page or show a 404?",
        "Check Run Configuration. For Static projects, confirm that Run file points to the correct HTML entry file and that Project root and Path are correct. For Node.js projects, confirm the working directory and command, and check the Terminal for startup errors."
      ],
      [
        "How do I change the entry HTML file?",
        "Open Run Config from the top toolbar. For a Static project, update Run file to the path of the HTML file you want to serve, then Save and Run."
      ],
      [
        "How do I run an Express server?",
        "Use a Node.js project, set the Node command to your server entry point or package script (for example, node server.js or npm run start), and ensure the server listens on the configured port/domain expected by the Editor runtime. Inspect the Terminal for startup errors if the Browser cannot connect."
      ],
      [
        "Is the Terminal a real terminal on my computer?",
        "No. It is a browser-based terminal connected to the Editor's virtual Node runtime. It does not provide unrestricted access to your computer's operating system or shell. Commands and package behavior are limited to what the runtime emulator implements."
      ],
      [
        "Why does npm install fail or behave differently from Node on my computer?",
        "The Editor uses a browser-based Node environment rather than your system Node installation. Native modules, operating-system processes, unsupported built-ins, and packages that require a full OS may not work. Check the error output and prefer packages that support browser or WebAssembly-based runtimes."
      ],
      [
        "Where do console.log messages appear?",
        "Node.js process output appears in the Editor Terminal. Output and errors from a page running in the embedded Browser appear in its DevTools Console. They are separate runtime contexts."
      ],
      [
        "How do I configure environment variables?",
        "Open a Welcome tab with the + button, choose Environment Variables, and add the name/value pairs. They are exposed to Node.js as process.env. Saving them into project files may expose secrets to anyone who receives the project, so keep credentials out of shared source repositories."
      ],
      [
        "Why can't my server be reached from the Browser?",
        "Confirm that the Node process started successfully, that it listens on the expected host and port, and that Run Configuration points to the correct domain and path. Check Run and Debug → Browser Network Endpoints for the runtime endpoint state."
      ],
      [
        "Can I run a project without opening the Browser?",
        "The project runner is designed to open or reuse the embedded Browser for its preview. You can still use Terminal to run supported commands and inspect server output independently."
      ]
    ]
  },
  {
    "category": "Browser, network, and downloads",
    "entries": [
      [
        "How do I open another Browser tab?",
        "In the embedded Browser tab, use the + button in its tab strip or press Ctrl+T. This creates a Browser navigation tab; it is different from adding another Editor workbench tab with the workbench + button."
      ],
      [
        "How do I open DevTools?",
        "Open the Browser workbench tab and select the terminal-shaped DevTools button in its toolbar. Left-click toggles DevTools visibility; right-click switches its dock between the side and bottom."
      ],
      [
        "Why does a website fail to load in the embedded Browser?",
        "The site may block cross-origin access, require browser features the embedded environment does not support, or be unreachable through the current network endpoints. Inspect DevTools Console and Network, then review Browser Settings → proxy gateway and fallback options. A proxy cannot bypass authentication or every site restriction."
      ],
      [
        "What is the CORS proxy setting for?",
        "It configures a network gateway that can fetch some cross-origin resources on behalf of the Browser. Enter a gateway URL in Browser Settings and enable fallback only when you have a second trusted gateway. Proxy services may see request URLs and data, so do not route private credentials through an untrusted service."
      ],
      [
        "Why does the address bar search instead of navigating?",
        "The Browser treats text that is not a valid URL as a search query. Enter a complete address such as https://example.com to navigate directly."
      ],
      [
        "Where are downloaded files stored?",
        "Downloads are managed by the embedded Browser and the browser hosting the Editor. Open the Browser Downloads panel to inspect recent items. The Retain downloaded files setting can keep copies in IndexedDB when enabled; automatic download behavior is separately configurable."
      ],
      [
        "How do I restore Browser tabs after reloading the Editor?",
        "Enable Restore open tabs in Browser Settings or the Browser section of Editor Settings. Saved browser sessions are associated with the current workspace and browser storage."
      ],
      [
        "Why is a browser download not appearing in the project?",
        "A normal browser download may be saved by the host browser rather than the Editor workspace. Enable Use in Browser under Settings → File Picker if you want supported Browser uploads and downloads routed through the Editor workspace picker."
      ],
      [
        "How do I change the Browser home page or search engine?",
        "Open Editor Settings → Browser or open the Browser's gear-shaped Settings dialog. Set Default tab and Search engine, then save the Browser settings."
      ]
    ]
  },
  {
    "category": "GitHub and version control",
    "entries": [
      [
        "Do I need GitHub to edit a local project?",
        "No. You can open and edit local or imported projects without signing in to GitHub. GitHub authentication is needed for GitHub repository browsing and remote operations, not ordinary file editing."
      ],
      [
        "Why does Source Control ask me to sign in?",
        "The GitHub-backed Source Control view needs an authenticated GitHub account to list repositories and push remote changes. Open Profile from the left Activity Bar and choose Sign in with GitHub."
      ],
      [
        "What is the difference between GitHub sign-in and the GitHub App?",
        "Signing in identifies your GitHub account. Installing the Node Editor GitHub App grants the application access to selected repositories. Some repository operations need both a signed-in account and App installation permissions for the target repository."
      ],
      [
        "How do I connect a workspace to a repository?",
        "Open Source Control from the left Activity Bar. Choose an existing repository and branch, or use Create GitHub Repository when no repository is selected. Review the changes before committing and pushing."
      ],
      [
        "What does Commit & Push do?",
        "It records the current workspace changes in a Git commit and sends that commit to the selected remote repository branch. Check the selected repository, branch, changed-file list, and commit message before using it."
      ],
      [
        "Why is a changed file missing from Source Control?",
        "Refresh Source Control and confirm that the file is inside the active workspace and not excluded by settings or ignore rules. Check whether node_modules is excluded. A hidden file can still be tracked, but files ignored by Git will not appear as ordinary untracked changes."
      ],
      [
        "What is Local Git Identity?",
        "It is the author name and email attached to local commits. Set it in Profile → Local Git Identity. It is separate from the GitHub account used to authenticate remote operations."
      ],
      [
        "Can I switch branches?",
        "Yes. Open Source Control and use the branch selector after choosing a repository. Review the current workspace changes before switching; branch changes may alter the project files."
      ],
      [
        "How do I resolve a merge conflict?",
        "Open the conflicted file from Source Control. Review the Base, Current, and Incoming versions and choose the correct content for each conflict. Remove or resolve every conflict marker, review the merged result, and save/stage the file before completing the merge."
      ],
      [
        "Does Restore Workspace delete my remote repository?",
        "Restoring a workspace replaces files in the local Editor workspace with content from the chosen commit. It is not the same as deleting the remote repository. Inspect the selected commit and current work before confirming, because uncommitted local changes may be overwritten."
      ]
    ]
  },
  {
    "category": "AI Chat and AI Asset Studio",
    "entries": [
      [
        "How do I open AI Chat?",
        "Open a Welcome tab with the + button and choose AI Chat in the AI group, or use Ctrl+Shift+A. The AI Chat tab has its own model selector, chat history, composer, attachment controls, and Settings."
      ],
      [
        "Why does AI Chat say no model is available?",
        "Open AI Chat Settings → Models. Activate an existing model, or choose Add remote model/Add local model and configure it. A remote model may need a valid endpoint and API key; a local model must be downloaded and loaded before use."
      ],
      [
        "How do I add an API provider?",
        "In AI Chat, open Settings → Models → Add remote model. Select a provider and API format, enter its endpoint and model ID, add its API key where required, and save. Use Browse models if the provider supports listing available models."
      ],
      [
        "Can AI Chat edit my project files?",
        "Yes, when the corresponding tools are available and their permissions allow it. The assistant can read/search files and may create, edit, move, or delete them. Review permission prompts and inspect important diffs or file contents after changes."
      ],
      [
        "How do I stop AI from changing files without asking?",
        "Open AI Chat Settings → Permissions and set the relevant file-writing, deletion, command, Browser, network, or GitHub permissions to Ask each time or Never allow. Avoid Always allow for operations you do not want performed without another prompt."
      ],
      [
        "Is it safe to export AI settings?",
        "Treat the exported JSON as sensitive. When Preserve API keys in export is enabled, provider credentials can be written into the exported file in plain text. Turn that option off before exporting settings you intend to share."
      ],
      [
        "Where are local AI model files stored?",
        "Supported local model files are cached in browser storage. Open AI Chat Settings → Cache to inspect cache usage and persistence information. The cache is specific to the browser profile and site storage."
      ],
      [
        "Why does a local model take a long time or fail to load?",
        "Local models may be several gigabytes and require sufficient storage, memory, and browser/WebGPU support. Check the model's compatibility information, available browser storage, and the status/error shown while loading. A model listing or tag does not guarantee it works in the local runtime."
      ],
      [
        "Can the AI assistant see my attachments?",
        "Only when you attach files through the chat and the selected model/provider supports the attachment type. Text, image, audio, video, and document support varies by model; the model configuration and attachment controls determine what can be sent."
      ],
      [
        "How do I generate an image?",
        "Open AI Studio from a Welcome tab's AI group. Choose a provider/model, load it, enter a prompt, configure available settings, and select Generate. Save an output with Save As or drag it into the project Explorer."
      ],
      [
        "What is the AI Asset Studio Gallery?",
        "The Gallery stores generated images and their prompt/settings metadata for later access. Open it from the Gallery button in AI Studio; use a saved entry to restore its settings, inspect details, rename it, save it elsewhere, or remove it from the gallery."
      ],
      [
        "Why is Generate disabled?",
        "The selected image model may still be loading, may have failed to initialize, or may not be ready. Select Load model and wait for the ready status; check the error panel and browser compatibility if loading fails."
      ]
    ]
  },
  {
    "category": "Images, audio, video, and 3D",
    "entries": [
      [
        "How do I edit a Piskel sprite?",
        "Open the .piskel file from Explorer and choose the Piskel view when it is offered. Edit the sprite in that view and save; automatic Piskel saving can be enabled in Settings → Image Editing."
      ],
      [
        "How do I edit an animated image?",
        "Select a supported animated image in Explorer and choose Animation Editor. Use the frame timeline to select and reorder frames, adjust frame durations, preview playback, and configure loop and export options."
      ],
      [
        "Why does an image show only a Raw view?",
        "The file may be unsupported by the image preview provider, invalid, or not recognized by its extension/MIME type. Try a common supported format such as PNG, JPEG, GIF, or WebP, and check whether the file is damaged."
      ],
      [
        "How do I change MP3 or WAV metadata?",
        "Open the audio file from Explorer and choose Edit Tags. Change supported metadata fields or album artwork, then choose Save Tags. The editor writes supported tag data into the audio file itself."
      ],
      [
        "How do I open AudioMass?",
        "Select a supported audio file in Explorer and choose Edit Audio from the file's view selector. AudioMass opens as a dedicated audio-editing view; save or export using its own controls."
      ],
      [
        "Why is the 8-Bit editor not showing for my audio?",
        "The 8-Bit view is registered for WAV files. Check that the file has a .wav extension and is a valid WAV file, then reopen it from Explorer."
      ],
      [
        "Can I edit video in the Editor?",
        "The built-in video preview can play supported video files, seek, change playback speed, and use fullscreen or Picture-in-Picture when supported by the browser. For timeline-based editing, open the FilmCraft Video Editor from a Welcome tab."
      ],
      [
        "How do I preview a 3D model?",
        "Select a supported model file in Explorer and choose 3D Viewer. You can orbit, pan, zoom, inspect the scene, and play model animations when the file contains supported animation clips."
      ],
      [
        "Why is a 3D model missing textures?",
        "The model may reference external image files that were not included or could not be resolved. Keep referenced textures alongside the model using the expected relative paths, or open the complete model package/archive when possible."
      ]
    ]
  },
  {
    "category": "Settings, saving, and troubleshooting",
    "entries": [
      [
        "Where are Editor settings stored?",
        "Most Editor preferences are stored in browser-local storage for the current site and browser profile. Workspace-specific configuration files, such as run and deployment settings, may be stored inside the project's .editor folder."
      ],
      [
        "Why are my settings different on another computer?",
        "Browser-local settings and caches are tied to the browser profile and device. They do not automatically synchronize. Workspace files that you deliberately save and commit may travel with the project, but personal preferences and browser credentials generally do not."
      ],
      [
        "What happens if I refresh the page?",
        "Unsaved in-memory state can be lost. Save the project first, and export a ZIP or commit changes when they matter. The Editor may restore recent projects, workbench layout, and Browser tabs from browser storage, but this is not a substitute for saving project files."
      ],
      [
        "Why can't I save back to my local folder?",
        "The browser may not support persistent folder handles, the original permission may have been revoked, or the project may have been opened through an import method that does not maintain a writable folder connection. Reopen the local folder and grant read/write permission, or use Export ZIP."
      ],
      [
        "Why is the Editor slow with a large project?",
        "Large dependency folders, many open previews, and large local model or media files can use substantial memory. Hide node_modules in Explorer, close tabs you do not need, avoid loading large local models while editing, and reopen the workspace if a browser tab has exhausted available memory."
      ],
      [
        "What should I do when a tool shows an error?",
        "Read the visible error text first and note which operation failed. For Run errors, inspect Terminal and Browser Console; for network errors, inspect Browser Network; for GitHub errors, verify sign-in, App access, repository permissions, and branch selection. Retry only after correcting the underlying issue."
      ],
      [
        "Does the Editor install browser extensions for me?",
        "No. The Extensions sidebar lists extensions supplied by the page embedding the Editor. The Editor does not currently provide its own extension marketplace or installer."
      ],
      [
        "Can I use the Editor embedded in my own website?",
        "Yes, the Editor can be integrated by a host page. The embedding page can register extensions and custom pages through EditorExtensionAPI and can use the available workspace APIs, events, tools, and theming integration. Integration setup is intended for developers rather than ordinary project editing."
      ],
      [
        "How do I report a bug or ask for help?",
        "Capture the exact steps that reproduce the issue, the affected file or feature, and any error message from the relevant Terminal, Browser Console, Network panel, or GitHub status. Avoid including API keys, access tokens, private project contents, or other secrets in a report."
      ]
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

      const search = document.createElement('div');
      search.className = 'editor-guide-search';
      const searchInputId = 'editor-guide-search-' + Math.random().toString(36).slice(2);
      const searchLabel = document.createElement('label');
      searchLabel.htmlFor = searchInputId;
      searchLabel.textContent = 'Search the guide and FAQ';
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.id = searchInputId;
      searchInput.placeholder = 'Try “save project”, “GitHub”, “404”, or “API key”…';
      searchInput.autocomplete = 'off';
      searchInput.spellcheck = false;
      searchInput.setAttribute('aria-label', 'Search guide features and frequently asked questions');
      const searchStatus = document.createElement('p');
      searchStatus.className = 'editor-guide-search-status';
      searchStatus.setAttribute('aria-live', 'polite');
      search.append(searchLabel, searchInput, searchStatus);
      page.appendChild(search);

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

      const featureHeading = document.createElement('h3');
      featureHeading.className = 'editor-guide-subheading';
      featureHeading.textContent = 'Feature guide';
      page.appendChild(featureHeading);

      const featureNodes = [];
      for (let index = 0; index < GUIDE_SECTIONS.length; index++) {
        const section = makeGuideSection(GUIDE_SECTIONS[index], index);
        featureNodes.push(section);
        page.appendChild(section);
      }

      const faqHeading = document.createElement('h3');
      faqHeading.className = 'editor-guide-subheading editor-guide-faq-heading';
      faqHeading.textContent = 'Frequently asked questions';
      page.appendChild(faqHeading);

      const faqIntro = document.createElement('p');
      faqIntro.className = 'editor-guide-intro';
      faqIntro.textContent = 'Answers to common setup, workflow, compatibility, privacy, and troubleshooting questions.';
      page.appendChild(faqIntro);

      const faqNodes = [];
      for (let sectionIndex = 0; sectionIndex < FAQ_SECTIONS.length; sectionIndex++) {
        const section = FAQ_SECTIONS[sectionIndex];
        const details = document.createElement('details');
        details.className = 'editor-guide-faq-section';
        if (sectionIndex === 0) details.open = true;

        const summary = document.createElement('summary');
        summary.textContent = section.category;
        details.appendChild(summary);

        const list = document.createElement('div');
        list.className = 'editor-guide-faq-list';
        for (const [question, answer] of section.entries) {
          const item = document.createElement('details');
          item.className = 'editor-guide-faq-item';
          const questionNode = document.createElement('summary');
          questionNode.textContent = question;
          const answerNode = document.createElement('p');
          answerNode.textContent = answer;
          item.append(questionNode, answerNode);
          item.dataset.searchText = (section.category + ' ' + question + ' ' + answer).toLowerCase();
          faqNodes.push({item, parent:details});
          list.appendChild(item);
        }
        details.appendChild(list);
        page.appendChild(details);
      }

      const noResults = document.createElement('p');
      noResults.className = 'editor-guide-no-results';
      noResults.textContent = 'No matching features or questions. Try a different search term.';
      noResults.hidden = true;
      page.appendChild(noResults);

      const updateSearch = () => {
        const query = searchInput.value.trim().toLowerCase();
        let featureMatches = 0;
        let faqMatches = 0;

        for (const section of featureNodes) {
          const cards = [...section.querySelectorAll('.editor-guide-entry')];
          let visible = 0;
          for (const card of cards) {
            const matches = !query || card.dataset.searchText.includes(query);
            card.hidden = !matches;
            if (matches) visible++;
          }
          section.hidden = visible === 0;
          featureMatches += visible;
          if (query && visible) section.open = true;
        }

        const visibleFaqParents = new Set();
        for (const {item, parent} of faqNodes) {
          const matches = !query || item.dataset.searchText.includes(query);
          item.hidden = !matches;
          if (matches) {
            faqMatches++;
            visibleFaqParents.add(parent);
          }
        }
        for (const section of page.querySelectorAll('.editor-guide-faq-section')) {
          const visible = visibleFaqParents.has(section);
          section.hidden = !visible;
          if (query && visible) section.open = true;
        }

        faqHeading.hidden = query && faqMatches === 0;
        faqIntro.hidden = query && faqMatches === 0;
        const total = featureMatches + faqMatches;
        searchStatus.textContent = query
          ? total + ' match' + (total === 1 ? '' : 'es') + ' · ' + featureMatches + ' feature' + (featureMatches === 1 ? '' : 's') + ' · ' + faqMatches + ' question' + (faqMatches === 1 ? '' : 's')
          : GUIDE_SECTIONS.reduce((sum, section) => sum + section.entries.length, 0) + ' features · ' + FAQ_SECTIONS.reduce((sum, section) => sum + section.entries.length, 0) + ' FAQ answers';
        noResults.hidden = total !== 0;
      };

      for (const section of featureNodes) {
        for (const card of section.querySelectorAll('.editor-guide-entry')) {
          card.dataset.searchText = (card.textContent || '').toLowerCase();
        }
      }
      searchInput.addEventListener('input', updateSearch);
      updateSearch();

      group.viewBody.appendChild(page);
      return page;
    }

    return {
      title:'Editor Guide',
      icon:'<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 10.5v5.2M12 7.5h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
      render
    };
  };
})();
