// English catalog — the SOURCE OF TRUTH for message keys. Every other
// language catalog is typed against these keys, so a missing translation is a
// compile error, not a runtime blank. `{name}`-style placeholders are
// interpolated by t().
export const en = {
  // Navigation & shell
  'nav.history': 'History',
  'nav.upload': 'Upload',
  'nav.coach': 'Coach',
  'nav.plan': 'Plan',
  'nav.settings': 'Settings',
  'app.switchProfile': '{name} · switch',
  'app.switchProfileTitle': 'Switch profile',

  // Profile gate
  'gate.whosRunning': "Who's running?",
  'gate.newProfile': '+ New profile',
  'gate.hi': 'Hi {name}',
  'gate.enterPin': 'Enter your PIN',
  'gate.wrongPin': 'Wrong PIN.',
  'gate.unlock': 'Unlock',
  'gate.back': 'Back',
  'gate.name': 'Name',
  'gate.pin': 'PIN',
  'gate.optional': '(optional)',
  'gate.pinHint':
    'A PIN deters casual access on a shared device. It does not encrypt your data.',
  'gate.create': 'Create profile',
  'gate.cancel': 'Cancel',
  'gate.deleteConfirm':
    'Delete profile "{name}" and ALL of its runs, plans, and chat history? This cannot be undone.',
  'gate.deleteAria': 'Delete profile {name}',

  // History
  'history.title': 'Run History',
  'history.empty': 'No runs yet.',
  'history.uploadCta': 'Upload a TCX file to get started.',
  'history.rpe': 'RPE {rpe}',

  // Upload
  'upload.title': 'Upload Run',
  'upload.dropHere': 'Drop .tcx files here',
  'upload.tapToChoose':
    'or tap to choose — one run, or a whole folder to import at once',
  'upload.privacyNote':
    'Parsing happens entirely in your browser — the file never leaves this device.',
  'upload.notTcx': '"{name}" is not a .tcx file.',
  'upload.parseFailed': 'Could not parse {name}: {message}',
  'upload.readFailed': 'Unexpected error reading {name}.',
  'upload.reviewTitle': 'How was this run?',
  'upload.saveFailed': 'Failed to save the run to local storage.',
  'upload.discard': 'Discard and choose another file',
  'upload.matchQuestion':
    'Looks like your planned {type} for {weekday}: “{description}” — was it?',
  'upload.matchYes': "Yes, that's it",
  'upload.matchNo': 'No, unplanned run',

  // Batch import (Sprint 15) — many files at once
  'upload.batchTitle': 'Import {count} runs',
  'upload.batchSubtitle':
    'Review before importing. Runs you already have are skipped automatically.',
  'upload.batchReading': 'Reading {count} files…',
  'upload.batchImport': 'Import {count} runs',
  'upload.batchImportOne': 'Import 1 run',
  'upload.batchNothing': 'Nothing new to import.',
  'upload.batchSelectAll': 'Select all',
  'upload.batchStatusDuplicate': 'Already imported',
  'upload.batchStatusError': 'Could not read',
  'upload.batchMatched': 'Matches plan',
  'upload.batchNoSubjective':
    'How each run felt is not asked for on a bulk import — you can add notes to individual runs later.',
  'upload.batchFailed': 'Failed to import the runs. Nothing was saved.',

  // Garmin import via the Worker (Sprint 15 stage B)
  'garmin.title': 'Import from Garmin',
  'garmin.connectHelp':
    'Run the export helper once with --link to connect your Garmin account, then paste the code it prints here. Your Garmin password never leaves your own machine.',
  'garmin.codeLabel': 'Link code',
  'garmin.connect': 'Connect',
  'garmin.badCode': "That doesn't look like a link code — it should start with fc_.",
  'garmin.from': 'From',
  'garmin.to': 'To',
  'garmin.fetch': 'Fetch runs',
  'garmin.fetchLast': 'Import last run',
  'garmin.importedLabel': 'Imported from Garmin',
  'garmin.fetching': 'Fetching {done} of {total}…',
  'garmin.disconnect': 'Disconnect Garmin',
  'garmin.noneFound': 'No runs found in that date range.',
  'garmin.failed': 'Could not reach Garmin. Please try again.',
  'garmin.assistantTitle': 'Use with Claude or Mistral',
  'garmin.assistantHelp':
    'Let your AI assistant read your Garmin runs. In Claude or Mistral, add a custom connector with this address, then paste your link code on the page that opens. Your run data will be sent to the assistant you connect.',
  'garmin.copyUrl': 'Copy address',
  'garmin.copyCode': 'Copy link code',
  'garmin.copied': 'Copied',
  'garmin.copyFailed': 'Could not copy. Please try again.',

  // Stat labels
  'stat.distance': 'Distance',
  'stat.time': 'Time',
  'stat.pace': 'Pace',
  'stat.laps': 'Laps',
  'stat.avgHr': 'Avg HR',
  'stat.maxHr': 'Max HR',
  'stat.cadence': 'Cadence',
  'stat.power': 'Power',
  'stat.ascent': 'Elevation gain',
  'stat.rpe': 'RPE',

  // Post-run form
  'form.rpeLegend': 'Effort (RPE 1 = easy · 10 = all-out)',
  'form.feelLegend': 'How did it feel?',
  'form.notes': 'Notes',
  'form.notesPlaceholder':
    'Anything the coach should know — route, weather, niggles…',
  'form.saving': 'Saving…',
  'form.save': 'Save run',

  // Feel tags (stored values stay English slugs; these are display labels)
  'feel.fresh': 'fresh',
  'feel.strong': 'strong',
  'feel.tired': 'tired',
  'feel.legs-heavy': 'legs heavy',
  'feel.sore': 'sore',
  'feel.slept-poorly': 'slept poorly',

  // Run detail
  'run.notFound': 'Run not found.',
  'run.backToHistory': 'Back to history',
  'run.back': '← History',
  'run.plannedWorkout': 'Planned workout',
  'run.notLinked': '— not linked (unplanned run) —',
  'chart.pace': 'Pace',
  'chart.hr': 'Heart rate',
  'chart.cadence': 'Cadence',
  'chart.power': 'Power',
  'table.lap': 'Lap',
  'table.time': 'Time',
  'table.pace': 'Pace',
  'table.hr': 'HR',
  'table.cadence': 'Cad',
  'table.watts': 'W',

  // Coach message injected after a run is saved
  'coach.runIntro': 'I just finished a run.',
  'coach.runQuestion': 'What do you make of it, and what should I do next?',
  'coach.plannedNote': 'This was my planned workout: "{description}"',
  'coach.batchIntro':
    'I just imported {count} past runs into my log ({range}).',
  'coach.batchQuestion':
    'Looking at this history as a whole, what patterns stand out, and what should I focus on next?',

  // Manual run entry
  'manual.link': 'or enter a run manually',
  'manual.title': 'Enter a Run',
  'manual.subtitle':
    'For a run with no file — a watch that did not sync, a treadmill session, or one logged from memory. Only date, distance and time are required.',
  'manual.date': 'Date',
  'manual.distance': 'Distance ({unit})',
  'manual.duration': 'Time',
  'manual.hours': 'h',
  'manual.minutes': 'm',
  'manual.seconds': 's',
  'manual.pacePreview': 'Pace: {pace}',
  'manual.optional': 'Optional — leave blank if you did not measure it',
  'manual.avgHr': 'Average heart rate (bpm)',
  'manual.maxHr': 'Maximum heart rate (bpm)',
  'manual.cadence': 'Average cadence (spm)',
  'manual.power': 'Average power (W)',
  'manual.errDistance': 'Enter a distance greater than zero.',
  'manual.errDuration': 'Enter a time greater than zero.',
  'manual.errDate': 'Choose a date that is not in the future.',
  'manual.errHrRange': 'Heart rate should be between 30 and 250 bpm.',
  'manual.errHrOrder': 'Maximum heart rate cannot be lower than the average.',
  'manual.errCadence': 'Cadence should be between 0 and 300 spm.',
  'manual.errPower': 'Power should be between 0 and 2000 W.',
  'manual.cancel': 'Cancel',

  // Chat
  'chat.offline':
    "You're offline — chat needs a network connection. Your run history still works.",
  'chat.addKeyBefore': 'Add your OpenRouter API key in',
  'chat.addKeyLink': 'Settings',
  'chat.addKeyAfter': 'to chat with the coach.',
  'chat.empty':
    'Upload a run or ask a training question to start the conversation.',
  'chat.thinking': 'Coach is thinking…',
  'chat.placeholder': 'Ask your coach…',
  'chat.send': 'Send',
  'chat.retry': 'Retry',
  'chat.errInvalidKey':
    'OpenRouter rejected the request — check your API key in Settings.',
  'chat.errRateLimit': 'Rate limited by OpenRouter. Wait a moment and retry.',
  'chat.errNetwork': 'Could not reach OpenRouter — check your connection.',
  'chat.errGeneric': 'Something went wrong talking to the coach.',
  'chat.errEmpty': 'The model returned an empty response. Try again.',

  // Plan
  'plan.createTitle': 'Create a Training Plan',
  'plan.createSubtitle':
    'The model builds a week-by-week plan from your goal and recent runs.',
  'plan.goal': 'Goal',
  'plan.goalPlaceholder': 'e.g. Sub-50 10k',
  'plan.raceDate': 'Race date',
  'plan.currentVolume': 'Current {unit}/week',
  'plan.runsPerWeek': 'Runs per week',
  'plan.needKey': 'Add your OpenRouter API key in Settings first.',
  'plan.addKeyBefore': 'Add your OpenRouter API key in',
  'plan.addKeyLink': 'Settings',
  'plan.addKeyAfter': 'to generate a plan.',
  'plan.errMalformed':
    'The model could not produce a valid plan (even after a retry). Try again, or pick a different plan model in Settings.',
  'plan.errGeneric': 'Plan generation failed unexpectedly.',
  'plan.generate': 'Generate plan',
  'plan.generating': 'Building your plan…',
  'plan.progressThinking': 'Model is thinking',
  'plan.progressWriting': 'Writing your plan',
  'plan.progressRetrying': 'Response was malformed — retrying',
  'plan.progressLine': '{label}… ({chars} characters)',
  'plan.contacting': 'Contacting the model…',
  'plan.patienceNote':
    'Reasoning models can take several minutes — keep this screen open, as phones pause background tabs. Pick an instruct model in Settings for a result in seconds.',
  'plan.header': '{weeks}-week plan · created {date}',
  'plan.weekOf': 'Week of {date}',
  'plan.archive': 'Archive plan & start a new one',
  'plan.archiveConfirm':
    'Archive this plan and start fresh? The plan and its history stay in your data but are no longer active.',

  // Workout types & statuses (stored values stay English; display labels here)
  'type.easy': 'easy',
  'type.tempo': 'tempo',
  'type.intervals': 'intervals',
  'type.long': 'long',
  'type.rest': 'rest',
  'type.race': 'race',
  'status.pending': 'pending',
  'status.completed': 'completed',
  'status.missed': 'missed',
  'status.skipped': 'skipped',

  // Settings
  'settings.title': 'Settings',
  'settings.preferences': 'Preferences',
  'settings.language': 'Language',
  'settings.units': 'Units',
  'settings.unitsMetric': 'Metric — kilometres, min/km',
  'settings.unitsImperial': 'Imperial — miles, min/mile',
  'settings.unitsHint':
    'Changes how values are shown. Your runs are always stored in metres, so switching never alters your data or your backups.',
  'settings.weekStart': 'Week starts on',
  'settings.sunday': 'Sunday',
  'settings.monday': 'Monday',
  'settings.weekStartHint': 'Used to group your training plan into weeks.',
  'settings.aiSection': 'AI Coach (OpenRouter)',
  'settings.apiKey': 'API key',
  'settings.show': 'Show',
  'settings.hide': 'Hide',
  'settings.apiKeyHint': 'Stored only in this browser. Sent only to openrouter.ai.',
  'settings.chatModel': 'Chat model',
  'settings.chatModelHint': 'Used for post-run coaching.',
  'settings.planModel': 'Plan model',
  'settings.planModelHint':
    'Used to generate training plans. Reasoning models produce the best plans but can take several minutes — instruct models finish in seconds and are more reliable on mobile.',
  'settings.save': 'Save settings',
  'settings.saved': 'Settings saved.',
  'settings.data': 'Data',
  'settings.dataDesc':
    "Backups contain the current profile's runs, plans, chat history, shoes, and settings (including your API key) as a JSON file.",
  'settings.export': 'Export backup',
  'settings.import': 'Import backup…',
  'settings.importCounts': '{runs} runs, {plans} plans, {messages} chat messages',
  'settings.importConfirm':
    'Import backup from {date} ({counts})?\n\nThis REPLACES all data currently on this device.',
  'settings.imported': 'Backup imported.',
  'settings.importRemapNote':
    'This backup came from a local device, so its runs will be re-keyed for your account. Links between runs, plans and shoes are preserved.',
  'settings.importedWithDropped':
    'Backup imported. {count} link(s) could not be matched and were cleared — the runs themselves are intact.',
  'settings.importFailed': 'Failed to import backup.',
  'settings.storage': 'Storage',
  'settings.storageLine': 'Using {usage} MB of {quota} MB available',
  'settings.protected': 'protected from browser eviction',
  'settings.notProtected': 'not yet protected from browser eviction',
  'settings.requestPersist': 'Request persistent storage',
  'settings.persistGranted': 'Persistent storage granted.',
  'settings.persistDeclined':
    'The browser declined for now — it usually grants this after the app is installed or used more.',
  'settings.danger': 'Danger zone',
  'settings.dangerDesc':
    "Wipe removes this profile's runs, plans, chat history, and settings permanently.",
  'settings.wipe': 'Wipe all data…',
  'settings.wipeExportPrompt':
    'Export a backup before wiping? (Recommended — this is your last chance.)',
  'settings.wipeConfirm':
    'Really delete ALL data for this profile — runs, plans, chat, and settings? This cannot be undone.',
  'settings.wiped': 'All data wiped.',

  // About & diagnostics (Sprint 14)
  'settings.about': 'About',
  'settings.aboutLine': 'v{version} · {sha} · built {built}',
  'settings.checkUpdate': 'Check for updates',
  'settings.checkingUpdate': 'Checking…',
  'settings.updateFound': 'A new version was found — see the banner above.',
  'settings.upToDate': "You're up to date.",
  'settings.updateCheckFailed': 'Could not check for updates.',
  'settings.diagnostics': 'Diagnostics',
  'settings.diagnosticsDesc':
    'A local log of errors and notable events, kept on this device to help troubleshoot problems. It never contains your API key, chat messages, or notes.',
  'settings.logEntries': '{count} entries logged',
  'settings.exportLog': 'Export log',
  'settings.clearLog': 'Clear log',
  'settings.clearLogConfirm':
    'Delete all logged diagnostic entries? This cannot be undone.',
  'settings.logCleared': 'Log cleared.',
  'update.available': 'A new version is ready.',
  'update.reload': 'Reload',

  // Shoe tracking (Sprint 13)
  'shoes.title': 'Shoes',
  'shoes.subtitle':
    'Track mileage on your running shoes and get a warning before they wear out.',
  'shoes.empty': 'No shoes registered yet.',
  'shoes.addNew': '+ Add a pair',
  'shoes.add': 'Add shoe',
  'shoes.name': 'Name',
  'shoes.brand': 'Brand',
  'shoes.initialDistance': 'Starting distance ({unit})',
  'shoes.retirementDistance': 'Replace after ({unit})',
  'shoes.progressLine': '{used} of {total} ({percent}%)',
  'shoes.retire': 'Retire',
  'shoes.unretire': 'Unretire',
  'shoes.retireConfirm':
    'Retire "{name}"? It will no longer be offered for new runs, but its history is kept.',
  'shoes.retiredBadge': 'retired',
  'shoes.warnBadge': 'near limit',
  'shoes.overBadge': 'over limit',
  'shoes.errName': 'Enter a name for the shoe.',
  'shoes.errThreshold': 'Enter a replacement distance greater than zero.',
  'shoes.errInitial': 'Starting distance cannot be negative.',
  'shoes.settingsDesc': 'Track mileage on your running shoes.',
  'shoes.manage': 'Manage shoes',
  'form.shoe': 'Shoes worn',
  'form.noShoe': '— not recorded —',
  'run.shoe': 'Shoes',
  'run.noShoe': '— not linked —',

  // Cloud account (Sprint 11 — cloud deployment only)
  'cloud.title': 'Sign in',
  'cloud.subtitle': 'This version keeps your runs in sync across your devices. Sign in with your email — no password to remember.',
  'cloud.email': 'Email address',
  'cloud.continue': 'Continue',
  'cloud.working': 'Working…',
  'cloud.connecting': 'Connecting…',
  'cloud.signOut': 'Sign out',
  'cloud.privacyNote': 'Your runs sync through the cloud, scoped to your account. Your OpenRouter API key never leaves this device.',

  // Model select
  'model.custom': 'Custom…',
  'model.customHint': 'Any model id from openrouter.ai/models works via Custom.',
  'model.customAria': '{label} — custom model id',
};

export type MessageKey = keyof typeof en;
