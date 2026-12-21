# Changelog

## v0.86.0 (2026-12-21)

### Features

- feat(subagents): working-on line and background icon on the panel row (#3012) (https://github.com/stuarthopwood/refract/pull/3079)

### Fixes

- fix(character): Personal Agent character polish follow-ups (https://github.com/stuarthopwood/refract/pull/3077)
- fix(settings): wrap character picker tile names at 200% zoom (https://github.com/stuarthopwood/refract/pull/3081)

### Other

- docs(plan): add row for #3075 gh stack draft PRs (https://github.com/stuarthopwood/refract/pull/3076)
- docs(plan): mark #2846 done (https://github.com/stuarthopwood/refract/pull/3078)
- docs(plan): move #2946 Settings narrow nav to v1 (https://github.com/stuarthopwood/refract/pull/3080)
- docs(plan): mark #2847 done (https://github.com/stuarthopwood/refract/pull/3082)

## v0.85.0 (2026-12-20)

### Features

- feat(voice): add click-to-toggle dictation and recording style setting (https://github.com/stuarthopwood/refract/pull/3067)

### Fixes

- fix(checklist): narrow-pane row layout and dependency label placement (https://github.com/stuarthopwood/refract/pull/3072)

### Other

- docs(plan): add rows for #3068, #3069, #3070 (https://github.com/stuarthopwood/refract/pull/3071)
- docs(plan): mark #3023 done (https://github.com/stuarthopwood/refract/pull/3073)

## v0.84.1 (2026-12-20)

### Fixes

- fix(scripts): canonicalise --repo and --root in worktrees:reap (https://github.com/stuarthopwood/refract/pull/3063)

## v0.84.0 (2026-12-20)

### Features

- feat(checklist): group list tabs and hide completed in Mine and All (https://github.com/stuarthopwood/refract/pull/3043)

### Fixes

- fix(scripts): reap merged worktrees holding generated src-tauri/binaries (https://github.com/stuarthopwood/refract/pull/3021)
- fix(voice): name the model, status and reason when a voice call fails (https://github.com/stuarthopwood/refract/pull/3059)

### Other

- docs(plan): move #2514 avatar packs to v1 (https://github.com/stuarthopwood/refract/pull/3016)
- docs(plan): add #3019 Gemini dictation local-model bug (https://github.com/stuarthopwood/refract/pull/3020)
- docs(plan): add voice and shortcut issues #3023-#3027 (https://github.com/stuarthopwood/refract/pull/3028)
- chore(deps-dev): bump vite from 7.3.7 to 7.3.8 in the npm_and_yarn group across 1 directory (https://github.com/stuarthopwood/refract/pull/3017)
- docs(plan): add checklist, notification sound and Gemini voice sample issues #3030-#3036 and #3029 (https://github.com/stuarthopwood/refract/pull/3037)
- docs(plan): add #3038 voice settings consolidation row (https://github.com/stuarthopwood/refract/pull/3040)
- docs(plan): add OMP 19.7.1 review and re-verify rows (#3041) (https://github.com/stuarthopwood/refract/pull/3042)
- docs/plan 2026 12 17 gemini (https://github.com/stuarthopwood/refract/pull/3045)
- docs(plan): add #3046 single voice picker row before #3038 (https://github.com/stuarthopwood/refract/pull/3047)
- docs(plan): add #3048 checklist remove and cap bug (https://github.com/stuarthopwood/refract/pull/3049)
- docs(plan): add #3051 to #3054 (Director steering, MCP approval, MCP grouping, Session instructions) (https://github.com/stuarthopwood/refract/pull/3055)
- docs(plan): add #3057 too-short dictation recording row (https://github.com/stuarthopwood/refract/pull/3058)
- docs(plan): add #3060 and record #3015 merged (https://github.com/stuarthopwood/refract/pull/3061)

## v0.83.0 (2026-12-17)

### Features

- feat(voice): Gemini dictation and spoken replies (https://github.com/stuarthopwood/refract/pull/2990)
- feat(theme): add the --accent-secondary label token to every theme (https://github.com/stuarthopwood/refract/pull/2986)
- feat(sessions): mark parent and child Sessions with icons in the Session list (https://github.com/stuarthopwood/refract/pull/2994)
- feat(checklist): show each item as a card with the run action on its own (https://github.com/stuarthopwood/refract/pull/2993)
- feat(chat): make every chat card borderless, including code blocks, tables and Mermaid (https://github.com/stuarthopwood/refract/pull/3001)
- feat(chat): merge the composer mode, role and reasoning into one pill and simplify the button row (https://github.com/stuarthopwood/refract/pull/3004)

### Fixes

- fix(build): clean Refract crates in the shared cargo target when another worktree built them (https://github.com/stuarthopwood/refract/pull/2985)

### Other

- docs/2977 plan row (https://github.com/stuarthopwood/refract/pull/2978)
- docs(plan): add UI Polish issues #2979 to #2983 (https://github.com/stuarthopwood/refract/pull/2984)
- docs(plan): add #2988 lib test 0xc0000005 crash (https://github.com/stuarthopwood/refract/pull/2989)
- docs(plan): mark #2932 done (PR #2990) (https://github.com/stuarthopwood/refract/pull/2991)
- docs(plan): mark #2977 done (https://github.com/stuarthopwood/refract/pull/2992)
- docs(plan): add #2995 voice sidecar build gap (https://github.com/stuarthopwood/refract/pull/2996)
- docs(plan): add #2997 checklist cards follow-up (https://github.com/stuarthopwood/refract/pull/2998)
- docs(plan): add #2927 Vitest load-timeout flake (https://github.com/stuarthopwood/refract/pull/2999)
- docs(plan): mark #2983 done (PR #3001) (https://github.com/stuarthopwood/refract/pull/3003)
- docs(plan): mark #2982 done (PR #3004) (https://github.com/stuarthopwood/refract/pull/3006)
- chore(tooling): add the Impeccable design skill (https://github.com/stuarthopwood/refract/pull/2976)

## v0.82.0 (2026-12-16)

### Features

- feat(checklist): mute row controls, highlight Next, mark waiting and done rows (https://github.com/stuarthopwood/refract/pull/2935)
- feat(personal-agent): character placements, sizes and a crisp canvas (https://github.com/stuarthopwood/refract/pull/2939)
- feat(voice): add Gemini cloud voice provider with the API key held in Rust (https://github.com/stuarthopwood/refract/pull/2947)
- feat(usage): voice usage page (https://github.com/stuarthopwood/refract/pull/2961)
- feat(voice): Gemini Live conversation for the Personal Agent (https://github.com/stuarthopwood/refract/pull/2967)

### Fixes

- fix(personal-agent): Hide turns off the persisted Show character setting (https://github.com/stuarthopwood/refract/pull/2938)
- fix(sessions): keep the sidebar usable in a short window (https://github.com/stuarthopwood/refract/pull/2940)
- fix(test): read one injected clock in the checklist item_message test (https://github.com/stuarthopwood/refract/pull/2924)
- fix(test): wait for the group synthesis call before the repeat check (https://github.com/stuarthopwood/refract/pull/2925)
- fix(git): a git timeout in pull_origin is an error, not NoOrigin or NoUpstream (https://github.com/stuarthopwood/refract/pull/2948)
- fix(avatar): a late deferred track no longer undoes remove_agent (https://github.com/stuarthopwood/refract/pull/2949)

### Other

- docs(plan): Gemini voice provider ADR and v1 p0 Live slice (https://github.com/stuarthopwood/refract/pull/2934)
- docs(plan): mark #2898 done (PR #2935) (https://github.com/stuarthopwood/refract/pull/2936)
- docs(voice): spec, plan and tasks for Gemini voice provider (#2931) (https://github.com/stuarthopwood/refract/pull/2942)
- docs(plan): mark #2873, #2874, #2833 and #2858 Done (https://github.com/stuarthopwood/refract/pull/2943)
- ci(ci-local): run cargo test with --no-fail-fast (https://github.com/stuarthopwood/refract/pull/2923)
- docs(plan): mark #2909, #2854 and #2908 Done and add #2944 (https://github.com/stuarthopwood/refract/pull/2945)
- test(session): wait on the stub, not a clock, in the idle-stop probe tests (https://github.com/stuarthopwood/refract/pull/2950)
- docs(plan): mark #2928, #2937 and #2944 Done (https://github.com/stuarthopwood/refract/pull/2952)
- docs(plan): mark #2931 done and add #2946 (https://github.com/stuarthopwood/refract/pull/2953)
- docs(voice): spec 157 voice usage on the Usage page (#2933) (https://github.com/stuarthopwood/refract/pull/2956)
- docs(voice): spec 156 Gemini dictation and spoken replies (https://github.com/stuarthopwood/refract/pull/2955)
- docs/2504 gemini live spec (https://github.com/stuarthopwood/refract/pull/2954)
- docs(voice): spec 157 Spec Kit conformance pass (#2933) (https://github.com/stuarthopwood/refract/pull/2957)
- docs(voice): spec 157 keeps shared types out of model.ts (#2933) (https://github.com/stuarthopwood/refract/pull/2958)
- docs(plan): mark #2933 done; add #2960, #2962, #2964 (https://github.com/stuarthopwood/refract/pull/2965)
- docs(plan): mark #2504 merged, awaiting key check (https://github.com/stuarthopwood/refract/pull/2968)
- docs(plan): mark #2959 and #2963 p3 (https://github.com/stuarthopwood/refract/pull/2969)
- docs(plan): OMP 19.7.0 review row and issues #2970, #2971 (https://github.com/stuarthopwood/refract/pull/2972)
- docs(plan): add #2973 Issue View comments (https://github.com/stuarthopwood/refract/pull/2974)

## v0.81.0 (2026-12-15)

### Features

- feat(rules): name Sessions and tasks for their work (https://github.com/stuarthopwood/refract/pull/2877)
- feat(sessions): add Default working mode for new Sessions (#2826) (https://github.com/stuarthopwood/refract/pull/2906)
- feat(session-list): replace New session from branch with New conversation in the Session menu (https://github.com/stuarthopwood/refract/pull/2910)
- feat(session-list): group the Session row menu into four groups (https://github.com/stuarthopwood/refract/pull/2911)
- feat(session-list): add Pull from origin to the Project menu (https://github.com/stuarthopwood/refract/pull/2912)
- feat(session-list): put the Projects header on one row with counts (https://github.com/stuarthopwood/refract/pull/2913)
- feat(session-list): empty project shows 0 and stays collapsed (https://github.com/stuarthopwood/refract/pull/2914)
- feat(session-list): sort sessions by recent activity, name or status (https://github.com/stuarthopwood/refract/pull/2915)
- feat(session-list): collapsed parent shows working and needs-you children (https://github.com/stuarthopwood/refract/pull/2916)
- feat(session-list): line-2 metadata rail with persona, role and counts (https://github.com/stuarthopwood/refract/pull/2917)

### Fixes

- fix(away): answer Refract host-tool approval cards in Away mode (https://github.com/stuarthopwood/refract/pull/2870)
- fix(chat): keep an accepted prompt sent when an overlapping request fails (https://github.com/stuarthopwood/refract/pull/2900)
- fix(test): share one cached narrow source walk for tree-walking tests (https://github.com/stuarthopwood/refract/pull/2921)
- fix(test): finish the findLocked parse and allow a cold PowerShell start (https://github.com/stuarthopwood/refract/pull/2922)

### Other

- docs(plan): record v0.80.0 release and #2858 (https://github.com/stuarthopwood/refract/pull/2869)
- docs(plan): mark #2823 done and add #2852, #2853, #2857, #2858 rows (https://github.com/stuarthopwood/refract/pull/2872)
- docs(plan): add rows for #2873, #2874 and #2875 (https://github.com/stuarthopwood/refract/pull/2876)
- docs/plan 2857 done (https://github.com/stuarthopwood/refract/pull/2879)
- docs(plan): add hidden launch script issue (https://github.com/stuarthopwood/refract/pull/2881)
- docs(plan): regenerate plan.html (2026-12-11) (https://github.com/stuarthopwood/refract/pull/2882)
- docs(sessions): amend spec 001 for default working mode (#2826) (https://github.com/stuarthopwood/refract/pull/2883)
- docs(plan): OMP 19.4.11 review row and issues #2884, #2885 (https://github.com/stuarthopwood/refract/pull/2886)
- docs(plan): add #2898 checklist colour polish (https://github.com/stuarthopwood/refract/pull/2899)
- docs(plan): OMP 19.6.1 review row and issue #2901 (https://github.com/stuarthopwood/refract/pull/2902)
- ci(local): add REFRACT_CI_JOBS and a per-step timing summary (https://github.com/stuarthopwood/refract/pull/2892)
- ci(local): skip the Rust steps when no Rust input changed (https://github.com/stuarthopwood/refract/pull/2893)
- ci(local): run clippy before tests and report cargo target size (https://github.com/stuarthopwood/refract/pull/2894)
- docs(plan): mark #2889, #2890 and #2891 done (https://github.com/stuarthopwood/refract/pull/2904)
- docs(plan): mark #2824 done, add #2887 and #2888 rows (https://github.com/stuarthopwood/refract/pull/2905)
- docs(plan): mark #2826 done (PR #2906) (https://github.com/stuarthopwood/refract/pull/2907)
- docs(plan): close #2225 session list stack and add #2896, #2897, #2908, #2909 (https://github.com/stuarthopwood/refract/pull/2919)

## v0.80.0 (2026-12-10)

### Features

- feat(personal-agent): name the Personal Agent and let Sessions message it (#2510) (https://github.com/stuarthopwood/refract/pull/2762)
- feat(checklist): graph chain highlight, status nodes and group cards (#2558) (https://github.com/stuarthopwood/refract/pull/2765)
- feat(checklist): compact two-line rows with a rail, readable durations and a progress bar (#2755) (https://github.com/stuarthopwood/refract/pull/2801)
- feat(chat): merge the Conversation tree into the Conversations dialog (https://github.com/stuarthopwood/refract/pull/2805)
- feat(checklist): separate Schedule, Dependencies and Ask/Value drawers with segmented controls (https://github.com/stuarthopwood/refract/pull/2809)
- feat(checklist): rename Do this item to Run with agent on the checklist row (https://github.com/stuarthopwood/refract/pull/2814)
- feat(chat): hand off long conversations automatically when safe (https://github.com/stuarthopwood/refract/pull/2816)
- feat(profile): show your profile avatar on your Personal Agent messages (https://github.com/stuarthopwood/refract/pull/2836)
- feat(checklist): run a step automatically at its time (#2644) (https://github.com/stuarthopwood/refract/pull/2753)
- feat(session-list): move Conversations into a History popover (https://github.com/stuarthopwood/refract/pull/2844)
- feat(avatar): Personal Agent character (#2512) (https://github.com/stuarthopwood/refract/pull/2754)
- feat(agent-tools): delete own-tree clean Sessions without a card (https://github.com/stuarthopwood/refract/pull/2850)

### Fixes

- fix(chat): Find in chat searches tool calls, notices and every transcript row (https://github.com/stuarthopwood/refract/pull/2770)
- fix(subagents): give Stages a brief title with an agent-name fallback (https://github.com/stuarthopwood/refract/pull/2773)
- fix(transport): parse and free deep OMP frames without recursion (https://github.com/stuarthopwood/refract/pull/2776)
- fix(settings): leave the advisor off until the user chooses a model (https://github.com/stuarthopwood/refract/pull/2781)
- fix(hooks): block git discard commands in the safe-delete hook (https://github.com/stuarthopwood/refract/pull/2790)
- fix(readiness): gate OMP on the reviewed 19.4 line instead of 18.17 (https://github.com/stuarthopwood/refract/pull/2794)
- fix(git): give changes_status tests their own timeout budgets (https://github.com/stuarthopwood/refract/pull/2819)
- fix(settings): list skill and hook descriptions up to 1,024 characters (https://github.com/stuarthopwood/refract/pull/2834)
- fix(session-list): show "No active sessions" when a Project has only archived Sessions (https://github.com/stuarthopwood/refract/pull/2855)

### Other

- docs(voice): sync spec 149 and plan with the default-voice decision (#2502) (https://github.com/stuarthopwood/refract/pull/2745)
- docs(spec): #2644 time-boxed steps run themselves (https://github.com/stuarthopwood/refract/pull/2751)
- docs(spec): #2512 Personal Agent character from the AI Studio kit (https://github.com/stuarthopwood/refract/pull/2752)
- docs(plan): add checklist panel layout issues #2755-#2757 (https://github.com/stuarthopwood/refract/pull/2758)
- docs(spec): #2510 name the Personal Agent and let Sessions message it (https://github.com/stuarthopwood/refract/pull/2759)
- docs(plan): OMP 19.4.8 review and #2760 (https://github.com/stuarthopwood/refract/pull/2761)
- docs(spec): #2558 checklist graph polish (https://github.com/stuarthopwood/refract/pull/2764)
- docs(plan): mark #2558 done, add #2763 and #2766 (https://github.com/stuarthopwood/refract/pull/2767)
- docs(plan): mark #2564 done; add #2769 and #2768 (https://github.com/stuarthopwood/refract/pull/2771)
- docs(plan): mark #2557 done and queue #2772 (https://github.com/stuarthopwood/refract/pull/2774)
- docs/plan 2534 done (https://github.com/stuarthopwood/refract/pull/2777)
- docs(plan): mark #2631 and #2511 done, add #2782 (https://github.com/stuarthopwood/refract/pull/2783)
- docs(design): add narrow-pane layout rules and PR layout gate (https://github.com/stuarthopwood/refract/pull/2789)
- docs(plan): queue session list layout issues (https://github.com/stuarthopwood/refract/pull/2791)
- docs(design): scope layout rules type sizes to each surface's ladder (https://github.com/stuarthopwood/refract/pull/2792)
- docs(plan): mark #2632 done, add #2778 and #2780 (https://github.com/stuarthopwood/refract/pull/2793)
- docs(plan): mark #2676 done (https://github.com/stuarthopwood/refract/pull/2795)
- docs(plan): add reap nested-root bug (https://github.com/stuarthopwood/refract/pull/2796)
- docs(plan): regenerate plan.html 2026-12-08 (https://github.com/stuarthopwood/refract/pull/2797)
- docs(plan): queue chat polish issues #2798 and #2799 (https://github.com/stuarthopwood/refract/pull/2800)
- docs(plan): mark #2755 done (https://github.com/stuarthopwood/refract/pull/2804)
- docs(plan): mark #2535 done (https://github.com/stuarthopwood/refract/pull/2807)
- docs(plan): mark #2756 done (https://github.com/stuarthopwood/refract/pull/2810)
- docs(spec): tick #2756 convergence tasks (https://github.com/stuarthopwood/refract/pull/2811)
- docs(plan): mark #2757 done and add #2812 and #2813 (https://github.com/stuarthopwood/refract/pull/2815)
- docs(plan): mark #2670 done (https://github.com/stuarthopwood/refract/pull/2818)
- docs(plan): mark #2813 done (https://github.com/stuarthopwood/refract/pull/2820)
- docs(plan): add #2817 row (https://github.com/stuarthopwood/refract/pull/2821)
- docs(plan): queue delete approval and away card issues (https://github.com/stuarthopwood/refract/pull/2825)
- docs(plan): queue default working mode setting (https://github.com/stuarthopwood/refract/pull/2827)
- style(right-pane): show checklist dependency labels in the accent colour (https://github.com/stuarthopwood/refract/pull/2828)
- docs(plan): mark #2539 done and queue #2829 (https://github.com/stuarthopwood/refract/pull/2830)
- docs(plan): mark #2487 done (https://github.com/stuarthopwood/refract/pull/2835)
- docs(plan): mark #2683 done and queue #2837 (https://github.com/stuarthopwood/refract/pull/2838)
- docs(plan): mark #2644 done and queue #2839 (https://github.com/stuarthopwood/refract/pull/2843)
- docs(plan): mark #2483 done and add its follow-up rows (https://github.com/stuarthopwood/refract/pull/2845)
- docs(plan): mark #2512 done and add #2846 and #2847 (https://github.com/stuarthopwood/refract/pull/2848)
- docs(plan): mark #2822 done via #2850 (https://github.com/stuarthopwood/refract/pull/2851)
- docs(plan): mark #2840 done and add #2854 (https://github.com/stuarthopwood/refract/pull/2856)

## v0.79.0 (2026-12-06)

### Features

- feat(voice): speech sidecar crate (#2500) (https://github.com/stuarthopwood/refract/pull/2733)
- feat(voice): push-to-talk in the composer (#2500) (https://github.com/stuarthopwood/refract/pull/2735)
- feat(voice): text-to-speech sidecar engine (#2502) (https://github.com/stuarthopwood/refract/pull/2741)
- feat(voice): spoken replies for the Personal Agent (#2502) (https://github.com/stuarthopwood/refract/pull/2742)

### Fixes

- fix(voice): gate the silence detector behind the sidecar feature (https://github.com/stuarthopwood/refract/pull/2739)

### Other

- docs(voice): Tauri-legal event names in specs 149 and 150 (https://github.com/stuarthopwood/refract/pull/2732)
- docs(plan): #2500 done, #2502 in progress (https://github.com/stuarthopwood/refract/pull/2737)

## v0.78.0 (2026-12-06)

### Features

- feat(checklist): dependency order, step numbers and parallel brackets (#2559) (https://github.com/stuarthopwood/refract/pull/2689)
- feat(chat): Rewind, Fork, Copy and Edit and resend on chat log messages (#2536) (https://github.com/stuarthopwood/refract/pull/2685)
- feat(checklist): owner avatars, computed Next step and Mine view (#2642) (https://github.com/stuarthopwood/refract/pull/2712)
- feat(checklist): time boxes, alarms and time groups (#2643) (https://github.com/stuarthopwood/refract/pull/2714)
- feat(director): Director mode limits the tool list at launch (#2672) (https://github.com/stuarthopwood/refract/pull/2715)
- feat(chat): Auto-prewalk setting, notice rows and plan-first ask (#2563) (https://github.com/stuarthopwood/refract/pull/2686)
- feat(personas): agent personas for subagents and Managers (#2675) (https://github.com/stuarthopwood/refract/pull/2724)
- feat(managers): Managers as child Sessions of a Director (#2673) (https://github.com/stuarthopwood/refract/pull/2726)
- feat(checklist): one checklist per Director tree (#2674) (https://github.com/stuarthopwood/refract/pull/2729)

### Other

- docs(voice): runtime ADR for local speech (#2499) (https://github.com/stuarthopwood/refract/pull/2706)
- docs(voice): text-to-speech model ADR (#2501) (https://github.com/stuarthopwood/refract/pull/2707)
- docs(spec): #2500 push-to-talk speech input (https://github.com/stuarthopwood/refract/pull/2708)
- docs(voice): live turn-taking ADR (#2503) (https://github.com/stuarthopwood/refract/pull/2709)
- docs(spec): #2502 spoken replies (https://github.com/stuarthopwood/refract/pull/2711)
- docs(spec): #2504 live conversation (https://github.com/stuarthopwood/refract/pull/2713)
- docs(plan): regenerate plan.html 2026-12-05 (https://github.com/stuarthopwood/refract/pull/2716)
- docs(plan): add #2717 pull from origin (https://github.com/stuarthopwood/refract/pull/2718)
- docs(plan): mark #2536, #2559, #2642, #2643 done; queue #2719, #2720 (https://github.com/stuarthopwood/refract/pull/2721)
- docs(plan): mark #2672 done (https://github.com/stuarthopwood/refract/pull/2722)
- docs/plan 2563 (https://github.com/stuarthopwood/refract/pull/2723)
- docs/plan 2675 (https://github.com/stuarthopwood/refract/pull/2725)
- docs/plan 2673 (https://github.com/stuarthopwood/refract/pull/2727)
- docs/renumber scenarios (https://github.com/stuarthopwood/refract/pull/2728)
- docs/plan 2674 (https://github.com/stuarthopwood/refract/pull/2730)

## v0.77.0 (2026-12-05)

### Features

- feat(chat): avatar generator spike page (#2511) (https://github.com/stuarthopwood/refract/pull/2690)
- feat(documents): code fence cards in the Rendered view (https://github.com/stuarthopwood/refract/pull/2697)
- feat(chat): one subagents card with a folding stage list (https://github.com/stuarthopwood/refract/pull/2698)
- feat(side-chat): steer mode with an inject block (https://github.com/stuarthopwood/refract/pull/2700)

### Fixes

- fix(session): synthesis tests no longer read the shared omp path cache (https://github.com/stuarthopwood/refract/pull/2693)
- fix(settings): borderless setting groups and a wider nav (https://github.com/stuarthopwood/refract/pull/2696)
- fix(chat): status column and centred meta on collapsed rows (https://github.com/stuarthopwood/refract/pull/2701)
- fix(chat): slash menu descriptions and quieter borders (https://github.com/stuarthopwood/refract/pull/2699)
- fix(session): project trust for untrusted project config (https://github.com/stuarthopwood/refract/pull/2703)

### Other

- docs(plan): regenerate plan.html 2026-12-04 (https://github.com/stuarthopwood/refract/pull/2694)
- docs(plan): record the 2026-12-04 renderer wave (https://github.com/stuarthopwood/refract/pull/2702)
- docs/plan 1205 (https://github.com/stuarthopwood/refract/pull/2704)

## v0.76.0 (2026-12-04)

### Features

- feat(chat): readout pills hide when empty; Changes shows files and lines (#434, #435) (https://github.com/stuarthopwood/refract/pull/2665)

### Other

- docs(plan): epic #2223 v2 done, v0.75.0 released (https://github.com/stuarthopwood/refract/pull/2666)
- docs(ci): record the fast-tier CI requirement in spec 016 as FR-017 (#1806, #1807) (https://github.com/stuarthopwood/refract/pull/2667)
- docs(plan): add Director mode epic and 2026-12-04 issues (https://github.com/stuarthopwood/refract/pull/2680)
- test(ipc): bound the remotes sweep test so a loaded machine cannot cut a check off (https://github.com/stuarthopwood/refract/pull/2681)
- docs(plan): regenerate plan.html 2026-12-04 (https://github.com/stuarthopwood/refract/pull/2682)
- docs(plan): add #2683 personal agent avatar (https://github.com/stuarthopwood/refract/pull/2684)
- ci(codeql): upload empty results instead of scanning docs-only pull requests (https://github.com/stuarthopwood/refract/pull/2687)
- docs(plan): regenerate plan.html 2026-12-04 (https://github.com/stuarthopwood/refract/pull/2688)

## v0.75.0 (2026-12-03)

### Fixes

- fix(right-pane): closing the last panel returns focus to its opener (#650) (https://github.com/stuarthopwood/refract/pull/2657)
- fix(chat): forced-colours focus outline on the transcript and cards (#650) (https://github.com/stuarthopwood/refract/pull/2658)
- fix(chat): View full call dialog survives a solo-to-group reshape (#650) (https://github.com/stuarthopwood/refract/pull/2659)
- fix(a11y): name the project filter popover and fix profile menu roles (#650) (https://github.com/stuarthopwood/refract/pull/2660)
- fix(chat): visible focus outline on composer pills (#650) (https://github.com/stuarthopwood/refract/pull/2661)

### Other

- docs(plan): #650 v2 done, epic #1137 v2 done, #2656 filed (https://github.com/stuarthopwood/refract/pull/2663)

## v0.74.0 (2026-12-03)

### Features

- feat(worktree): delete-incomplete row, retry and shown-counts confirm (#657) (https://github.com/stuarthopwood/refract/pull/2650)
- feat(settings): leftover worktrees list with safe remove (#657) (https://github.com/stuarthopwood/refract/pull/2651)
- feat(storage): startup temp and quarantine sweep (#657) (https://github.com/stuarthopwood/refract/pull/2652)

### Other

- docs(security): add SECURITY.md and plan the Security epic #2614 (https://github.com/stuarthopwood/refract/pull/2627)
- docs(spec): epic #1271 worktree hygiene phases (#657) (https://github.com/stuarthopwood/refract/pull/2612)
- docs(plan): add the portable defaults epic and its two v1 bugs (https://github.com/stuarthopwood/refract/pull/2641)
- docs(plan): add #2628 to the Security epic rows (https://github.com/stuarthopwood/refract/pull/2629)
- docs(plan): put the checklist owner, time box and auto-run issues at the top (https://github.com/stuarthopwood/refract/pull/2646)
- docs(plan): record #2620 closure in the Security epic (https://github.com/stuarthopwood/refract/pull/2647)
- ci(dependabot): group codeql-action updates (https://github.com/stuarthopwood/refract/pull/2648)
- chore(deps): bump the codeql-action group with 2 updates (https://github.com/stuarthopwood/refract/pull/2649)
- docs(plan): #657 done, epic #1271 v2 done (https://github.com/stuarthopwood/refract/pull/2654)

## v0.73.0 (2026-12-03)

### Features

- feat(usage): USD budget formatting and usage-limit readout (#1977, #521) (https://github.com/stuarthopwood/refract/pull/2599)
- feat(usage): spend split by agent kind (#2036) (https://github.com/stuarthopwood/refract/pull/2600)
- feat(usage): headline tile trends and sparklines (#2037) (https://github.com/stuarthopwood/refract/pull/2601)
- feat(settings): cache-warming settings rows (#2527) (https://github.com/stuarthopwood/refract/pull/2603)
- feat(settings): global spend cap and cost-cap banner (#2523) (https://github.com/stuarthopwood/refract/pull/2604)

### Fixes

- fix(usage): stop nesting max() in the project-name subquery (#2606) (https://github.com/stuarthopwood/refract/pull/2607)

### Other

- docs(spec): epic #2230 usage and cost phases (https://github.com/stuarthopwood/refract/pull/2597)
- docs(plan): epic #2230 v2 done (https://github.com/stuarthopwood/refract/pull/2609)
- test(usage): live check script for epic #2230 (https://github.com/stuarthopwood/refract/pull/2610)

## v0.72.0 (2026-12-03)

### Features

- feat(settings): switch for omp's git guard on the main checkout (#2524) (https://github.com/stuarthopwood/refract/pull/2590)
- feat(approvals): per-Project restricted folders that always ask (#2525) (https://github.com/stuarthopwood/refract/pull/2592)

### Other

- test(chat): live-verify the Asked-user line from saved history and forms (#2160) (https://github.com/stuarthopwood/refract/pull/2591)
- docs(plan): epic #2224 v2 done (https://github.com/stuarthopwood/refract/pull/2596)

## v0.71.0 (2026-12-02)

### Features

- feat(chat): translucent cards so the watermark shows through (https://github.com/stuarthopwood/refract/pull/2580)
- feat(design): chat row fade-in, panel slide and collapse motion (https://github.com/stuarthopwood/refract/pull/2582)

### Fixes

- fix(design): retune theme luminance offenders and gate display profiles (https://github.com/stuarthopwood/refract/pull/2588)
- fix(design): shared focus classes, picker hex constant and on-grid sizes (https://github.com/stuarthopwood/refract/pull/2579)

### Other

- refactor(design): one PanelSectionHeader for PR timeline, changes and diffs (https://github.com/stuarthopwood/refract/pull/2584)
- refactor(design): app menu bar uses a shared MenuBar primitive (https://github.com/stuarthopwood/refract/pull/2578)
- refactor(design): one shared ListboxOption for menus and pickers (https://github.com/stuarthopwood/refract/pull/2581)
- docs(plan): epic #2229 v2 done (https://github.com/stuarthopwood/refract/pull/2589)

## v0.70.0 (2026-12-02)

### Features

- feat(profile): show the app version with a copy button (#1994) (https://github.com/stuarthopwood/refract/pull/2547)
- feat(settings): show model cost tiers and a recommended model per role (#2020) (https://github.com/stuarthopwood/refract/pull/2549)
- feat(settings): shared types and IPC contract for curated omp settings (#691) (https://github.com/stuarthopwood/refract/pull/2554)
- feat(settings): Rust plumbing for curated omp settings (#691) (https://github.com/stuarthopwood/refract/pull/2566)
- feat(settings): Agent section and curated setting rows (#691) (https://github.com/stuarthopwood/refract/pull/2568)
- feat(settings): curated agent feature toggles (#691) (https://github.com/stuarthopwood/refract/pull/2570)
- feat(settings): link the second opinion switch to its model (#475) (https://github.com/stuarthopwood/refract/pull/2574)

### Fixes

- fix(chat): show the issue icon on issue pills (#2469) (https://github.com/stuarthopwood/refract/pull/2548)

### Other

- docs(plan): regenerate plan.html 2026-12-02 (https://github.com/stuarthopwood/refract/pull/2572)
- docs(release): record the first CI-signed release v0.69.0 (#1808) (https://github.com/stuarthopwood/refract/pull/2573)
- docs(plan): epic #2228 v2 scope done (https://github.com/stuarthopwood/refract/pull/2576)

## v0.69.0 (2026-12-02)

### Features

- feat(release): signature-verify helper and CI-first release finish (#1808) (https://github.com/stuarthopwood/refract/pull/2518)
- feat(release): build, sign and publish releases from the tag workflow (#1808) (https://github.com/stuarthopwood/refract/pull/2519)

### Fixes

- fix(release): install dependencies before the release suite (#1808) (https://github.com/stuarthopwood/refract/pull/2546)
- fix(git): match worktree admin entries when the path uses a Windows short name (#1808) (https://github.com/stuarthopwood/refract/pull/2552)

### Other

- docs(plan): add the checklist dependency label colour to v1 (https://github.com/stuarthopwood/refract/pull/2540)
- docs(plan): add per-Session right pane state to v1 (https://github.com/stuarthopwood/refract/pull/2544)
- test: make process-spawning and deadline tests tolerate load (#2542) (https://github.com/stuarthopwood/refract/pull/2545)
- docs(settings): spec and plan for curated OMP settings (#691) (https://github.com/stuarthopwood/refract/pull/2550)
- docs(plan): regenerate plan.html 2026-12-02 (https://github.com/stuarthopwood/refract/pull/2551)
- docs(spike): probe curated omp settings (#691) (https://github.com/stuarthopwood/refract/pull/2553)
- docs(plan): add the composer, checklist, Markdown and Subagents bugs to v1 (https://github.com/stuarthopwood/refract/pull/2560)
- docs(plan): drop #2555, the composer draft report was not a bug (https://github.com/stuarthopwood/refract/pull/2561)
- docs(plan): add the chat search bug and the auto-prewalk setting to v1 (https://github.com/stuarthopwood/refract/pull/2565)
- docs(release): tick T015 after the passing dry run (#1808) (https://github.com/stuarthopwood/refract/pull/2562)

## v0.68.0 (2026-12-02)

### Features

- feat(release): add the CI signing-cert creation script (#1808) (https://github.com/stuarthopwood/refract/pull/2508)
- feat(updater): trust the CI signing cert beside the current one (#1808) (https://github.com/stuarthopwood/refract/pull/2517)

### Other

- docs(plan): add #2496 and #2497 to the v1 queue (https://github.com/stuarthopwood/refract/pull/2498)
- docs(plan): add the v2 voice epic #2505 (https://github.com/stuarthopwood/refract/pull/2506)
- docs(release): plan CI signing and publishing (#1808) (https://github.com/stuarthopwood/refract/pull/2507)
- docs(release): fix spec 146 tests rule, cargo target and dispatch check (#1808) (https://github.com/stuarthopwood/refract/pull/2509)
- docs: record the Personal Agent name and character decisions (#2510, #2515) (https://github.com/stuarthopwood/refract/pull/2516)

## v0.67.0 (2026-12-01)

### Features

- feat(git-changes): amend, push and open-PR controls (#1061) (https://github.com/stuarthopwood/refract/pull/2491)

### Other

- docs(plan): add #2483, #2484 and #2485 to the v1 queue (https://github.com/stuarthopwood/refract/pull/2486)
- docs(plan): add #2487, #2488 and #2489 to the v1 queue (https://github.com/stuarthopwood/refract/pull/2490)
- docs(plan): mark #1061 done and epic #1135's v2 scope done (https://github.com/stuarthopwood/refract/pull/2492)

## v0.66.0 (2026-12-01)

### Features

- feat(profile): hide low-memory Triage when nothing can be stopped (https://github.com/stuarthopwood/refract/pull/2478)
- feat(git-changes): AI commit message from staged changes (https://github.com/stuarthopwood/refract/pull/2479)

### Fixes

- perf(github): overlap Home refresh gh calls and measure startup paths (https://github.com/stuarthopwood/refract/pull/2480)

### Other

- docs(plan): mark #1954, #1060 and #2341 done (https://github.com/stuarthopwood/refract/pull/2481)

## v0.65.0 (2026-12-01)

### Features

- feat(shortcuts): Ctrl+B toggles the Session list (#453) (https://github.com/stuarthopwood/refract/pull/2470)
- feat(chat): group the slash menu by source (#760) (https://github.com/stuarthopwood/refract/pull/2471)
- feat(right-pane): compact scrolling tab strip (#2106) (https://github.com/stuarthopwood/refract/pull/2472)
- feat(chat): prefetch reference hover cards (#1947) (https://github.com/stuarthopwood/refract/pull/2473)

### Other

- test(sessions): cover idle stop and parent envelope (#846, #2062) (https://github.com/stuarthopwood/refract/pull/2467)
- docs(plan): mark #453, #760, #2106, #1947 done (https://github.com/stuarthopwood/refract/pull/2476)

## v0.64.0 (2026-11-30)

### Features

- feat(sessions): parent Session envelope and From parent chip (#2062) (https://github.com/stuarthopwood/refract/pull/2464)
- feat(sessions): stop idle agents after a set time, wake on send (#846) (https://github.com/stuarthopwood/refract/pull/2465)

### Other

- docs(plan): mark epic 1272 v2 done (https://github.com/stuarthopwood/refract/pull/2466)

## v0.63.0 (2026-11-30)

### Features

- feat(chat): tool row overflow View full call and derived result counts (https://github.com/stuarthopwood/refract/pull/2461)
- feat(chat): ref links drop the doubled hash and INFERENCE tags render as an icon (https://github.com/stuarthopwood/refract/pull/2460)
- feat(chat): one action state per chat pane and a Scroll to top button (https://github.com/stuarthopwood/refract/pull/2462)

### Other

- docs(plan): refresh plan.html from live GitHub data (https://github.com/stuarthopwood/refract/pull/2454)
- docs(plan): v1 cleared, v2 epic order (https://github.com/stuarthopwood/refract/pull/2455)

## v0.62.0 (2026-11-30)

### Features

- feat(transport): collab capability gate and idle canary, Part A (#1639, #1701) (https://github.com/stuarthopwood/refract/pull/2452)

## v0.61.0 (2026-11-30)

### Features

- feat(chat): Goal and Pre-walk composer modes (#1865) (https://github.com/stuarthopwood/refract/pull/2449)

### Other

- docs(plan): mark epic 1136 done (https://github.com/stuarthopwood/refract/pull/2450)

## v0.60.0 (2026-11-30)

### Features

- feat(usage): auto-repair unambiguous Refract tool-argument slips and count them (#2053) (https://github.com/stuarthopwood/refract/pull/2445)

### Other

- docs(plan): mark epic 2230 done (https://github.com/stuarthopwood/refract/pull/2446)
- refactor(settings): require the agent dir for the pre-installed skills overlay (https://github.com/stuarthopwood/refract/pull/2447)

## v0.59.0 (2026-11-30)

### Features

- feat(chat): save pasted images to the blob store and give the agent the path (#431) (https://github.com/stuarthopwood/refract/pull/2442)
- feat(settings,chat): theme picker columns and Ask card accent answers (#2311, #2303) (https://github.com/stuarthopwood/refract/pull/2441)

## v0.58.0 (2026-11-30)

### Features

- feat(git-panel): Git changes panel polish, sync and Explorer git actions (#1135) (https://github.com/stuarthopwood/refract/pull/2436)

### Other

- docs(plan): mark epic 1135 done (https://github.com/stuarthopwood/refract/pull/2437)

## v0.57.0 (2026-11-29)

### Features

- feat(preinstalled): bundled prompt macros and /readme (#2046) (https://github.com/stuarthopwood/refract/pull/2426)
- feat(preinstalled): bundled refract-handoff skill, config overlay and items IPC (#2047) (https://github.com/stuarthopwood/refract/pull/2428)
- feat(preinstalled): refract-safe-delete hook (#2048) (https://github.com/stuarthopwood/refract/pull/2430)
- feat(settings): Commands, skills and hooks section (#2049) (https://github.com/stuarthopwood/refract/pull/2431)

### Other

- docs(plan): mark epic 2050 done (https://github.com/stuarthopwood/refract/pull/2433)

## v0.56.0 (2026-11-29)

### Features

- feat(chat): one shared pane banner above the composer (#2169) (https://github.com/stuarthopwood/refract/pull/2416)
- feat(scratch): one %TEMP%/refract-scratch folder with mandatory cleanup (#1972) (https://github.com/stuarthopwood/refract/pull/2418)
- feat(session-cleanup): archive Sessions whose pull request merged and delete after a period (#476) (https://github.com/stuarthopwood/refract/pull/2420)

### Fixes

- fix(scratch): drop the shebang so vitest can import check-scratch-folder (https://github.com/stuarthopwood/refract/pull/2423)
- fix(tests): isolate parallel Rust tests that flake on Windows (#2368) (https://github.com/stuarthopwood/refract/pull/2424)

### Other

- docs/plan epic 2223 done (https://github.com/stuarthopwood/refract/pull/2417)
- docs/plan 2026 11 29 1271 (https://github.com/stuarthopwood/refract/pull/2422)

## v0.55.0 (2026-11-29)

### Features

- feat(chat): item references with hover cards and the merge card (#1864, #1880) (https://github.com/stuarthopwood/refract/pull/2413)

### Other

- docs/plan 2026 11 29 html (https://github.com/stuarthopwood/refract/pull/2412)
- docs/plan 2026 11 29 1273 (https://github.com/stuarthopwood/refract/pull/2414)

## v0.54.0 (2026-11-29)

### Features

- feat(pull-requests): preselect the repository's default merge method (https://github.com/stuarthopwood/refract/pull/2403)
- feat(settings): group settings as cards (https://github.com/stuarthopwood/refract/pull/2405)
- feat(settings): per-Project MCP server policy (https://github.com/stuarthopwood/refract/pull/2406)

### Other

- docs(plan): mark #498 done (https://github.com/stuarthopwood/refract/pull/2404)
- chore(indent): fix odd indentation and remove the allow-list (https://github.com/stuarthopwood/refract/pull/2408)
- docs(plan): mark epic 2228 done (https://github.com/stuarthopwood/refract/pull/2409)
- docs(plan): mark epic 1918 done (https://github.com/stuarthopwood/refract/pull/2410)

## v0.53.0 (2026-11-29)

### Features

- feat(sessions): Personal Agent reaches Sessions in every Project (https://github.com/stuarthopwood/refract/pull/2398)
- feat(personal-agent): animated orb with Settings toggles and a one-line idle row (https://github.com/stuarthopwood/refract/pull/2399)

### Other

- docs(spec): Personal Agent reach, orb and one-line row (epic 2060) (https://github.com/stuarthopwood/refract/pull/2397)
- docs(plan): mark epic 2060 done (https://github.com/stuarthopwood/refract/pull/2401)

## v0.52.2 (2026-11-29)

### Fixes

- fix(composer): readable ghost text and spell-check menu in every text field (https://github.com/stuarthopwood/refract/pull/2392)
- fix(a11y): announce persistent errors and Session status changes once (https://github.com/stuarthopwood/refract/pull/2393)
- fix(a11y): close the remaining WCAG items (https://github.com/stuarthopwood/refract/pull/2394)

## v0.52.1 (2026-11-28)

### Fixes

- fix(omp): bound omp config calls by one deadline after the lock (https://github.com/stuarthopwood/refract/pull/2388)
- perf(omp): stream assistant messages from OMP delta frames (https://github.com/stuarthopwood/refract/pull/2389)

## v0.52.0 (2026-11-28)

### Features

- feat(terminal): add a Terminal panel to the right pane (#3) (https://github.com/stuarthopwood/refract/pull/2379)
- feat(right-pane): edit Markdown file tabs in Rendered and Source views (https://github.com/stuarthopwood/refract/pull/2385)

### Fixes

- fix(right-pane): rail toggles show the action glyph and Show or Hide tooltips (https://github.com/stuarthopwood/refract/pull/2382)
- fix(file-explorer): land keyboard focus on the target row after long jumps (https://github.com/stuarthopwood/refract/pull/2383)
- fix(scripts): drop the shebang so the startup-chunk test can import the check (https://github.com/stuarthopwood/refract/pull/2386)

### Other

- docs(right-pane): spec the editable Markdown tabs on CodeMirror 6 (#878) (https://github.com/stuarthopwood/refract/pull/2381)

## v0.51.0 (2026-11-28)

### Features

- feat(composer): turn pasted code snippets into fenced code blocks (#525) (https://github.com/stuarthopwood/refract/pull/2372)
- feat(composer): start a new Conversation with /new <prompt> (#1827) (https://github.com/stuarthopwood/refract/pull/2373)
- feat(chat): style Away Mode replies and Refract context lines apart (#2320) (https://github.com/stuarthopwood/refract/pull/2376)

### Fixes

- fix(sessions): count distinct files in the Changes pill (#2111) (https://github.com/stuarthopwood/refract/pull/2371)
- fix(dialogs): keep dialog content inside the panel (#2322) (https://github.com/stuarthopwood/refract/pull/2374)
- fix(chat): one line height for chat text and Markdown Advisor text (#360) (https://github.com/stuarthopwood/refract/pull/2375)

### Other

- docs(composer): converge epic #1136 specs (https://github.com/stuarthopwood/refract/pull/2367)
- docs/plan 2026 11 28 html (https://github.com/stuarthopwood/refract/pull/2370)

## v0.50.0 (2026-11-28)

### Features

- feat(agents): keep only running and current Stages in the agent list (https://github.com/stuarthopwood/refract/pull/2358)
- feat(agents): global Agents panel with one group per Session (https://github.com/stuarthopwood/refract/pull/2359)
- feat(subagents): background agents in the Subagents card, Session-wide Stage numbers and per-agent Show (https://github.com/stuarthopwood/refract/pull/2361)
- feat(subagents): full Stage titles, failed Stages stay open, per-segment tooltips (https://github.com/stuarthopwood/refract/pull/2362)
- feat(agents): Agents panel tints, one scroll bar per region and truncated-text tooltips (https://github.com/stuarthopwood/refract/pull/2363)
- feat(subagents): tiny model writes a summary line for each agent card (https://github.com/stuarthopwood/refract/pull/2364)

### Fixes

- fix(sessions): steer peer Session messages into a running turn (https://github.com/stuarthopwood/refract/pull/2365)

### Other

- docs(spec): converge epic #1272 Subagents follow-ups (https://github.com/stuarthopwood/refract/pull/2360)

## v0.49.0 (2026-11-28)

### Features

- feat(conversations): delete Conversations, show sizes, retention and log cleanup (https://github.com/stuarthopwood/refract/pull/2344)
- feat(sessions): delay the Session hover card and badge collapsed Project headers (https://github.com/stuarthopwood/refract/pull/2346)
- feat(sessions): show each Session's Conversations in the session list (https://github.com/stuarthopwood/refract/pull/2347)
- feat(plan): mute closed issue rows in plan.html (https://github.com/stuarthopwood/refract/pull/2349)
- feat(chat): Conversation tree with Rewind, Fork and labels (https://github.com/stuarthopwood/refract/pull/2354)

### Fixes

- fix(checklist): count a plain get as seen so the change hint clears (https://github.com/stuarthopwood/refract/pull/2352)

### Other

- docs(plan): mark #2161 and #440 done (https://github.com/stuarthopwood/refract/pull/2345)
- docs/plan 2026 11 27 html refresh (https://github.com/stuarthopwood/refract/pull/2348)
- docs(plan): queue #2350 Checklist hint fix after #2318 (https://github.com/stuarthopwood/refract/pull/2351)
- docs/plan 2026 11 27 2350 done (https://github.com/stuarthopwood/refract/pull/2353)
- docs(plan): mark epic #2225 and #2350 done (https://github.com/stuarthopwood/refract/pull/2355)
- docs(conversations): document delete, retention and tree commands (https://github.com/stuarthopwood/refract/pull/2356)

## v0.48.1 (2026-11-27)

### Fixes

- fix(scripts): token-guard-probe CLI tests pass on Linux (#2330) (https://github.com/stuarthopwood/refract/pull/2331)
- perf(lists): cached and fresher PR and issue lists (#1894, #1895) (https://github.com/stuarthopwood/refract/pull/2337)
- perf(github): cache the gh rate-limit probe (#1896) (https://github.com/stuarthopwood/refract/pull/2338)
- perf(startup): show the window before deferred startup work (#1897, #1898) (https://github.com/stuarthopwood/refract/pull/2339)

### Other

- docs(spec): epic #1272 agents panel and subagent retention FRs and convergence tasks (https://github.com/stuarthopwood/refract/pull/2332)
- docs(spec): epic #1136 /new prompt and pasted-image path FRs and convergence tasks (https://github.com/stuarthopwood/refract/pull/2334)
- docs(spec): goal and prewalk composer modes (#1865) (https://github.com/stuarthopwood/refract/pull/2335)
- docs(spec): typed code snippet preview in the composer (#525) (https://github.com/stuarthopwood/refract/pull/2336)
- docs/1901 plan done (https://github.com/stuarthopwood/refract/pull/2342)

## v0.48.0 (2026-11-27)

### Features

- feat(installer): install gh-stack at a pinned tag (https://github.com/stuarthopwood/refract/pull/2306)
- feat(plan): v1 build order, later releases and no weekly schedule (https://github.com/stuarthopwood/refract/pull/2314)
- feat(subagents): Stage rows, flat single-agent Stage and one-button sub-cards in the chat card and drawer (https://github.com/stuarthopwood/refract/pull/2326)

### Fixes

- fix(tests): bound the delete-check test and isolate test git (https://github.com/stuarthopwood/refract/pull/2310)

### Other

- docs(plan): add #2296 and regenerate plan.html (https://github.com/stuarthopwood/refract/pull/2297)
- feat/2128 release pr route (https://github.com/stuarthopwood/refract/pull/2298)
- docs/plan 2026 11 27 stages (https://github.com/stuarthopwood/refract/pull/2301)
- ci(tests): fast tier on pull requests and test strategy (https://github.com/stuarthopwood/refract/pull/2302)
- docs/plan 2026 11 27 ask digest (https://github.com/stuarthopwood/refract/pull/2304)
- docs/plan 2026 11 27 agent summary (https://github.com/stuarthopwood/refract/pull/2309)
- docs(plan): add #2311 theme picker columns (https://github.com/stuarthopwood/refract/pull/2312)
- test(away): backfill Away Mode and approval policy tests (https://github.com/stuarthopwood/refract/pull/2313)
- test(updates): backfill updater and install tests (https://github.com/stuarthopwood/refract/pull/2315)
- test(git): backfill worktree and Session lifecycle tests (https://github.com/stuarthopwood/refract/pull/2316)
- docs/plan 2026 11 27 1810 closeout (https://github.com/stuarthopwood/refract/pull/2317)
- docs/plan 2026 11 27 card redesign (https://github.com/stuarthopwood/refract/pull/2319)
- docs(plan): add #2320 Away Mode and Refract context line styling (https://github.com/stuarthopwood/refract/pull/2321)
- docs(plan): pull #360 into v1 and add #2322 theme dialog overflow (https://github.com/stuarthopwood/refract/pull/2323)
- docs(plan): record #2318 token refinement (https://github.com/stuarthopwood/refract/pull/2324)
- docs(spec): epic #1901 performance FRs and convergence tasks (https://github.com/stuarthopwood/refract/pull/2327)

## v0.47.0 (2026-11-27)

### Features

- feat(controls): M3 slider, chart tooltips and in-memory filters (https://github.com/stuarthopwood/refract/pull/2282)
- feat(shell): remove the status bar and add skeleton loading on Usage (https://github.com/stuarthopwood/refract/pull/2283)
- feat(motion): honour reduce motion across animations (https://github.com/stuarthopwood/refract/pull/2285)
- feat(themes): theme-id parity and Dark (high contrast) focus and contrast (https://github.com/stuarthopwood/refract/pull/2286)
- feat(themes): add 13 light and dark themes (https://github.com/stuarthopwood/refract/pull/2287)
- feat(design-system): skeleton loading, one shared spinner and blurred reload overlay (https://github.com/stuarthopwood/refract/pull/2290)
- feat(settings): theme file JSON Schema and format help (https://github.com/stuarthopwood/refract/pull/2291)
- feat(design-system): lighter menu surfaces and divider separators (https://github.com/stuarthopwood/refract/pull/2292)

### Other

- docs(plan): add #2272 to #2280 under epic #2229 (https://github.com/stuarthopwood/refract/pull/2281)
- refactor(design-system): model picker filter and inline status use shared components (https://github.com/stuarthopwood/refract/pull/2289)
- docs(plan): epic #2229 v1 scope done (https://github.com/stuarthopwood/refract/pull/2294)

## v0.46.0 (2026-11-27)

### Features

- feat(chat): tool targets setting, fixed status column and no-op chevrons (https://github.com/stuarthopwood/refract/pull/2263)
- feat(chat): size message images to their pixels and polish the viewer (https://github.com/stuarthopwood/refract/pull/2265)
- feat(chat): follow the end of the transcript consistently (https://github.com/stuarthopwood/refract/pull/2267)
- feat(subagents): tint the card instead of nesting borders, render results as Markdown (https://github.com/stuarthopwood/refract/pull/2268)
- feat(chat): show bash Truncated/Minimized badges and a static Pseudo view (https://github.com/stuarthopwood/refract/pull/2269)

### Fixes

- fix(chat): clickable header badges and Geist Mono ligature advances (https://github.com/stuarthopwood/refract/pull/2264)

## v0.45.0 (2026-11-27)

### Features

- feat(usage): add 14 day, month-to-date and year-to-date ranges (https://github.com/stuarthopwood/refract/pull/2256)
- feat(token-guard): default cache retention to long (https://github.com/stuarthopwood/refract/pull/2258)
- feat(usage): categorise tool-call errors (https://github.com/stuarthopwood/refract/pull/2260)

### Fixes

- fix(usage): use the gauge icon for Usage (https://github.com/stuarthopwood/refract/pull/2254)
- fix(usage): keep the view interactive under the refresh overlay (https://github.com/stuarthopwood/refract/pull/2255)
- fix(usage): attribute spend by stable project id (https://github.com/stuarthopwood/refract/pull/2259)

## v0.44.0 (2026-11-26)

### Features

- feat(chat): expand answered Ask questions by default (https://github.com/stuarthopwood/refract/pull/2248)

### Fixes

- fix(chat): even out the Ask card option note bar (https://github.com/stuarthopwood/refract/pull/2245)
- fix(chat): drop the border and fill from the Ask card hover note hint (https://github.com/stuarthopwood/refract/pull/2246)
- fix(chat): render Ask card questions and option descriptions as Markdown (https://github.com/stuarthopwood/refract/pull/2247)
- fix(away): answer every dialog safely and tell the agent why (https://github.com/stuarthopwood/refract/pull/2250)
- fix(plan): enforce plan mode under rpc-ui and switch to the Plan role (https://github.com/stuarthopwood/refract/pull/2251)

### Other

- docs/plan 2026 11 25 peer steer (https://github.com/stuarthopwood/refract/pull/2220)
- docs(plan): place #2218 and #2219 (https://github.com/stuarthopwood/refract/pull/2221)
- docs(plan): record the v1 scope, 25 epics and #2209 (https://github.com/stuarthopwood/refract/pull/2234)
- chore(plan): add pnpm plan:html to build the v1 plan page (https://github.com/stuarthopwood/refract/pull/2233)
- docs(plan): put the Away Mode fixes first and add #2235 (https://github.com/stuarthopwood/refract/pull/2237)
- docs(plan): add #2240 Subagents panel polish (https://github.com/stuarthopwood/refract/pull/2241)
- docs(plan): add #2242 Subagents card polish and recount v1 (https://github.com/stuarthopwood/refract/pull/2243)
- docs(plan): regenerate plan.html for 113 v1 issues (https://github.com/stuarthopwood/refract/pull/2244)

## v0.43.0 (2026-11-26)

### Features

- feat(subagents): tiny-role synthesis and summary fields for the Subagents card (#1925) (https://github.com/stuarthopwood/refract/pull/2210)
- feat(subagents): shared Subagents view-model for card and panel (#1925) (https://github.com/stuarthopwood/refract/pull/2211)
- feat(chat): redesigned Subagents chat card (#1926, #1927, #1928, #1929) (https://github.com/stuarthopwood/refract/pull/2212)
- feat(subagents): right-pane Subagents panel on the shared view-model (#1930) (https://github.com/stuarthopwood/refract/pull/2213)

### Fixes

- fix(subagents): stop real-clock and lock races in the lib suite (https://github.com/stuarthopwood/refract/pull/2216)

### Other

- docs(subagents): spec, ADR 0013 and grill record for the shared view-model (#1925) (https://github.com/stuarthopwood/refract/pull/2207)
- docs(subagents): spec and convergence phases for the card redesign children (#1926-#1930) (https://github.com/stuarthopwood/refract/pull/2208)
- docs(plan): mark DD-3 Subagents card redesign done (#1931) (https://github.com/stuarthopwood/refract/pull/2215)

## v0.42.1 (2026-11-25)

### Fixes

- fix(ask): shared Ask form shell and footer, stable notice role, footer error clears on edit (https://github.com/stuarthopwood/refract/pull/2203)
- fix(ask): reject quote and bidi labels, share the invisible-character table, info toast for closed asks (https://github.com/stuarthopwood/refract/pull/2205)

### Other

- docs(ask): tick T510-T512 and record T517 as not run (#2140) (https://github.com/stuarthopwood/refract/pull/2200)
- docs(ask): record the #2140 live check on OMP 19.1.1 (T517) (https://github.com/stuarthopwood/refract/pull/2201)
- docs(ask): record the OMP 19.1.1 native ask tool-list probe (https://github.com/stuarthopwood/refract/pull/2204)

## v0.42.0 (2026-11-25)

### Features

- feat(chat): keep tool-call intent on OMP v19 and show its brief label (https://github.com/stuarthopwood/refract/pull/2187)
- feat(tools): write tools.commands on OMP 19 and show tool commands as tool rows (https://github.com/stuarthopwood/refract/pull/2193)
- feat(ask): render OMP v19 whole-form requests in the Ask card (#2140) (https://github.com/stuarthopwood/refract/pull/2196)

### Fixes

- fix(readiness): let newer OMP majors start with an unverified-version warning (https://github.com/stuarthopwood/refract/pull/2182)
- fix(session): cancel unknown blocking extension requests instead of hanging (https://github.com/stuarthopwood/refract/pull/2183)

### Other

- docs(plan): add #2180 Ask card note hint polish (https://github.com/stuarthopwood/refract/pull/2181)
- docs(plan): add #2184 Ask card note bar polish (https://github.com/stuarthopwood/refract/pull/2185)
- docs(plan): add #2189 transcript status icon alignment (https://github.com/stuarthopwood/refract/pull/2190)
- docs(chat): spec the tool intent label and v19 intent tracing (https://github.com/stuarthopwood/refract/pull/2186)
- docs(tools): spec OMP v19 tool commands and the tools.commands key (https://github.com/stuarthopwood/refract/pull/2192)
- docs(ask): spec the whole-form form request (#2140) (https://github.com/stuarthopwood/refract/pull/2191)

## v0.41.0 (2026-11-24)

### Features

- feat(chat): show recommendation reasons and several recommended options (https://github.com/stuarthopwood/refract/pull/2138)
- feat(chat): add option notes to the Question card (https://github.com/stuarthopwood/refract/pull/2157)
- feat(chat): one Asked-user line for every finished ask (https://github.com/stuarthopwood/refract/pull/2164)

### Fixes

- fix(session): make the handoff gate tests independent of process latency (https://github.com/stuarthopwood/refract/pull/2175)

### Other

- docs(plan): OMP v19.1.1 review ledger, Ask v19 bump row, Phase E items (https://github.com/stuarthopwood/refract/pull/2143)
- docs(plan): rescope #2140 and add #2144 (https://github.com/stuarthopwood/refract/pull/2145)
- docs(plan): record #2127 reproduction on main (https://github.com/stuarthopwood/refract/pull/2146)
- docs(plan): correct the #2127 cause (https://github.com/stuarthopwood/refract/pull/2147)
- docs(chat): spec reasons and several recommended options on the Question card (https://github.com/stuarthopwood/refract/pull/2137)
- docs(plan): mark #1985 rest done (https://github.com/stuarthopwood/refract/pull/2148)
- docs/plan 2026 11 23 polish (https://github.com/stuarthopwood/refract/pull/2153)
- docs(plan): place #2149 to #2152 in the Queue and record decisions (https://github.com/stuarthopwood/refract/pull/2154)
- docs(chat): spec option notes on the Question card (https://github.com/stuarthopwood/refract/pull/2156)
- docs(plan): mark #1987 done (https://github.com/stuarthopwood/refract/pull/2159)
- docs/plan 2026 11 23 conv storage (https://github.com/stuarthopwood/refract/pull/2162)
- docs(chat): spec the Asked-user line (FR-139) (https://github.com/stuarthopwood/refract/pull/2163)
- docs(plan): mark epic #1990 done (https://github.com/stuarthopwood/refract/pull/2166)
- docs(plan): add #2167 checklist item dependencies (https://github.com/stuarthopwood/refract/pull/2168)
- docs(plan): add #2169 chat banner consolidation (https://github.com/stuarthopwood/refract/pull/2170)
- docs/plan 2026 11 24 themes (https://github.com/stuarthopwood/refract/pull/2174)
- docs(plan): add #2176 checklist upkeep in the tool description (https://github.com/stuarthopwood/refract/pull/2177)

## v0.40.0 (2026-11-22)

### Features

- feat(chat): multi-select keys and selected counter on the Question card (https://github.com/stuarthopwood/refract/pull/2133)
- feat(chat): add the refract_ask host tool that replaces native ask (https://github.com/stuarthopwood/refract/pull/2134)

### Fixes

- fix(chat): make the selected Ask card option visually distinct (https://github.com/stuarthopwood/refract/pull/2132)

### Other

- docs(plan): place #2127 and #2128 (https://github.com/stuarthopwood/refract/pull/2129)
- docs(chat): Refract owns the ask tool, #1990 grill outcome (ADR 0012) (https://github.com/stuarthopwood/refract/pull/2130)
- docs(chat): specify the refract_ask host tool (https://github.com/stuarthopwood/refract/pull/2131)

## v0.39.0 (2026-11-21)

### Features

- feat(checklist-store): Checklist data model and per-Session store (https://github.com/stuarthopwood/refract/pull/2118)
- feat(checklist-panel): bespoke right-pane Checklist panel (https://github.com/stuarthopwood/refract/pull/2121)
- feat(checklist-controls): per-item controls and send path (https://github.com/stuarthopwood/refract/pull/2122)
- feat(checklist-card): checklist item source line in chat (https://github.com/stuarthopwood/refract/pull/2123)

### Other

- docs/plan 2026 11 20 polish (https://github.com/stuarthopwood/refract/pull/2112)
- docs(checklist): rename interactive plan to Checklist and record #2011 grill (https://github.com/stuarthopwood/refract/pull/2113)
- UI Polish: Chat: extension notify notices use the accent colour and a Bot icon (#2114) (https://github.com/stuarthopwood/refract/pull/2115)
- docs(plan): add #2116 plan-mode enforcement bug row (https://github.com/stuarthopwood/refract/pull/2117)
- docs(plan): add #2119 checklist store follow-ups row (https://github.com/stuarthopwood/refract/pull/2120)
- docs(plan): close epic #2015 (Checklist) (https://github.com/stuarthopwood/refract/pull/2124)
- test(checklist-card): keep the session-file entry type out of the drift scan (https://github.com/stuarthopwood/refract/pull/2125)

## v0.38.0 (2026-11-19)

### Features

- feat(sessions): agent tools to archive, stop, pause, resume and delete Sessions (#1860) (https://github.com/stuarthopwood/refract/pull/2057)
- feat(themes): add Amber Obsidian theme (#fcc527 accents on the Obsidian palette) (https://github.com/stuarthopwood/refract/pull/2086)
- feat(sessions): show nested Sessions as a collapsible tree in the Session list (https://github.com/stuarthopwood/refract/pull/2084)
- feat(agent-tools): list, start and switch Conversations with a handoff (#1861) (https://github.com/stuarthopwood/refract/pull/2102)
- feat(right-pane): open files and diffs as tabs, collapsible chat, wider pane (https://github.com/stuarthopwood/refract/pull/2107)

### Fixes

- fix(scripts): skip docs/design mockup bundles in check:indent (https://github.com/stuarthopwood/refract/pull/2077)
- fix(settings): show real save status on Settings rows and while the migration holds the lock (https://github.com/stuarthopwood/refract/pull/2080)
- fix(usage): count a Conversation's subagent and advisor spend in its total (#2070) (https://github.com/stuarthopwood/refract/pull/2103)

### Other

- docs(plan): add #2041 spellcheck, #2042 watermark upload, #2043 ref-link hash, #2044 inference icon (https://github.com/stuarthopwood/refract/pull/2045)
- docs(plan): add pre-installed commands/skills/hooks epic #2050 and children #2046-#2049 (https://github.com/stuarthopwood/refract/pull/2051)
- docs(plan): add #2053 tool-call error categorisation and refract_* auto-repair (https://github.com/stuarthopwood/refract/pull/2054)
- docs(plan): add #2055 consistent chat card transparency for watermark (https://github.com/stuarthopwood/refract/pull/2056)
- docs(plan): add #2058 fix code-snippet ligature overlap (https://github.com/stuarthopwood/refract/pull/2059)
- docs(plan): add #2062 restyle child-Session preamble as chip and trim tokens (https://github.com/stuarthopwood/refract/pull/2063)
- docs(sessions): spec for #1861 conversation handoff tools (https://github.com/stuarthopwood/refract/pull/2064)
- docs/plan 2026 11 18 reprioritise (https://github.com/stuarthopwood/refract/pull/2065)
- docs(settings): spec for #2002 #1940 #1765 save status on Settings rows (https://github.com/stuarthopwood/refract/pull/2066)
- docs: add Ask redesign design reference bundle (https://github.com/stuarthopwood/refract/pull/2067)
- docs(sessions): spec for #1862 session list tree for nested Sessions (https://github.com/stuarthopwood/refract/pull/2068)
- docs(design): add subagents chat card redesign reference bundle for #1931 (https://github.com/stuarthopwood/refract/pull/2069)
- docs/plan 2026 11 18 usage bug (https://github.com/stuarthopwood/refract/pull/2071)
- docs(plan): close #706 as superseded and add #2072 (https://github.com/stuarthopwood/refract/pull/2073)
- docs(plan): bump #2070 above DD themes (daily-driver usage bug) (https://github.com/stuarthopwood/refract/pull/2074)
- docs(plan): add #2075 right-pane file/diff tabs; supersede #1102 and #732 (https://github.com/stuarthopwood/refract/pull/2076)
- docs/plan 2026 11 18 personas (https://github.com/stuarthopwood/refract/pull/2079)
- docs(context): tighten CONTEXT.md wording (maintenance sweep, every entry preserved) (https://github.com/stuarthopwood/refract/pull/2081)
- docs(plan): add #2082 Forbid guard test follow-up (https://github.com/stuarthopwood/refract/pull/2083)
- docs(plan): add #2085 Session tree review follow-ups (https://github.com/stuarthopwood/refract/pull/2087)
- docs(plan): add #2088 extension and custom slash commands refused (https://github.com/stuarthopwood/refract/pull/2089)
- fix/2088 extension slash commands (https://github.com/stuarthopwood/refract/pull/2090)
- docs: file OMP v19.0.0 review outcomes and fix stale artifact:// comment (https://github.com/stuarthopwood/refract/pull/2092)
- docs(plan): file extension UI epic #2093 with slices, glossary, and ADR (https://github.com/stuarthopwood/refract/pull/2100)
- docs(plan-protocol): design the interactive plan protocol (#2010) (https://github.com/stuarthopwood/refract/pull/2104)
- docs(plan-store): plan the interactive plan store (#2011) (https://github.com/stuarthopwood/refract/pull/2105)
- docs(plan): add #2106 right pane tab strip follow-ups (https://github.com/stuarthopwood/refract/pull/2108)

## v0.37.0 (2026-11-17)

### Features

- feat(sessions): Personal Agent data model (#2004) (https://github.com/stuarthopwood/refract/pull/2017)
- feat(sessions): Personal Agent repo-only features show an empty state (#2007) (https://github.com/stuarthopwood/refract/pull/2022)
- feat(sessions): create and launch the Personal Agent in the home folder (#2005) (https://github.com/stuarthopwood/refract/pull/2023)
- feat(sessions): Personal Agent launcher row above the projects list (#2006) (https://github.com/stuarthopwood/refract/pull/2030)

### Other

- docs(plan): add Personal Agent epic #2008 and children #2004-#2007 (https://github.com/stuarthopwood/refract/pull/2009)
- docs(plan): add interactive plan epic #2015 and children #2010-#2014 (https://github.com/stuarthopwood/refract/pull/2016)
- docs(spec): #2005 and #2007 grill decisions (#2008) (https://github.com/stuarthopwood/refract/pull/2019)
- docs(plan): add #2020 model cost tier + recommendation row (https://github.com/stuarthopwood/refract/pull/2021)
- Add Contributor Covenant Code of Conduct (https://github.com/stuarthopwood/refract/pull/1956)
- Add MIT License to the project (https://github.com/stuarthopwood/refract/pull/1957)
- chore(deps): bump pnpm/action-setup from 6.1.0 to 6.1.1 (https://github.com/stuarthopwood/refract/pull/1963)
- docs(plan): mark #2005 and #2007 done (#2008) (https://github.com/stuarthopwood/refract/pull/2024)
- docs(plan): add #2025 OMP /commit opportunity (18.21.0 review) (https://github.com/stuarthopwood/refract/pull/2026)
- docs(plan): add #2027 ask-card selection visibility bug (https://github.com/stuarthopwood/refract/pull/2028)
- docs(plan): record OMP 18.21.0 review ledger row (https://github.com/stuarthopwood/refract/pull/2029)
- docs(plan): add #2031 away-mode ask-tool bug (https://github.com/stuarthopwood/refract/pull/2032)
- docs(plan): add #2033 ask-card markdown rendering bug (https://github.com/stuarthopwood/refract/pull/2034)
- docs(plan): add usage items #2035 (filter bug), #2036 (pie), #2037 (trend) (https://github.com/stuarthopwood/refract/pull/2038)

## v0.36.0 (2026-11-14)

### Features

- feat(issues): borderless accent-text label overflow chip (#1873) (https://github.com/stuarthopwood/refract/pull/1999)

### Fixes

- fix(settings): label the task model role Task, not Subagent (#1879) (https://github.com/stuarthopwood/refract/pull/1998)
- fix(chat): blur the history behind the Starting agent notice (#1892) (https://github.com/stuarthopwood/refract/pull/2000)
- fix(chat): Ask card recommended option is visible, preselected and one key from accepted (#1985) (https://github.com/stuarthopwood/refract/pull/1997)

## v0.35.0 (2026-11-13)

### Features

- feat(chat): ref links open the right pane (#1950) (https://github.com/stuarthopwood/refract/pull/1969)
- feat(pull-requests): stacked pull requests via gh stack (#1867) (https://github.com/stuarthopwood/refract/pull/1968)
- feat(#1859): agents create and nest Sessions (https://github.com/stuarthopwood/refract/pull/1967)

### Fixes

- fix(chat): name the live ask card and tighten its live check (#1941) (https://github.com/stuarthopwood/refract/pull/1970)
- fix(composer): chip shows the role from start and resume (#1878) (https://github.com/stuarthopwood/refract/pull/1996)

### Other

- docs(plan): queue #1980 flaky worktree delete-check test (https://github.com/stuarthopwood/refract/pull/1981)
- docs(plan): add #1982 chat/status-line preview and #1983 percent sliders (https://github.com/stuarthopwood/refract/pull/1984)
- docs(plan): add ask-card redesign epic #1990 and children #1985-#1989 (https://github.com/stuarthopwood/refract/pull/1991)
- docs(plan): add #1992 first-install ghost button row (https://github.com/stuarthopwood/refract/pull/1993)
- docs(plan): add #1994 app version in profile menu row (https://github.com/stuarthopwood/refract/pull/1995)

## v0.34.0 (2026-11-13)

### Features

- feat(sessions): agent Session read tools and messaging (#1858) (https://github.com/stuarthopwood/refract/pull/1953)

### Fixes

- fix(chat): advisory stripe beside body only and accent agent rows (#1876, #1877) (https://github.com/stuarthopwood/refract/pull/1960)
- fix(settings): state where compaction starts once (#1872) (https://github.com/stuarthopwood/refract/pull/1958)
- fix(session): resume starts a stopped paused Session (#1890) (https://github.com/stuarthopwood/refract/pull/1959)

### Other

- docs(plan): file #1946 plan-mode role and #1947 ref tooltip prefetch (https://github.com/stuarthopwood/refract/pull/1948)
- docs(plan): add Queue rows for filed issues and set Wave 2 (https://github.com/stuarthopwood/refract/pull/1949)
- docs(plan): add #1950 chat ref-link right-pane row (https://github.com/stuarthopwood/refract/pull/1952)
- docs(context): add Session message term and ADR 0008 (#1858) (https://github.com/stuarthopwood/refract/pull/1951)
- docs(plan): add #1954 low-memory triage-button row (https://github.com/stuarthopwood/refract/pull/1955)
- docs(plan): add #1961 tool-call view-full-call menu row (https://github.com/stuarthopwood/refract/pull/1962)
- chore(settings): live-verify token-guard keys (#1935) (https://github.com/stuarthopwood/refract/pull/1964)
- docs(plan): add #1972 central scratch-folder feature row (https://github.com/stuarthopwood/refract/pull/1973)
- docs(agents): put all scratch under C:/Scratch and always tidy it (https://github.com/stuarthopwood/refract/pull/1971)
- docs(plan): record OMP 18.20.0 review ledger row (#1976, #1977) (https://github.com/stuarthopwood/refract/pull/1978)
- docs(plan): queue #1974 dev scripts scratch under %TEMP%\scratch (https://github.com/stuarthopwood/refract/pull/1975)

## v0.33.0 (2026-11-12)

### Features

- feat(composer): slash commands before the agent starts (https://github.com/stuarthopwood/refract/pull/1837)
- feat(composer): # picker to search and insert issue and PR references (https://github.com/stuarthopwood/refract/pull/1844)
- feat(chat): combined card for HTML-form asks (https://github.com/stuarthopwood/refract/pull/1938)
- feat(session): pause cancels running subagents (https://github.com/stuarthopwood/refract/pull/1939)

### Fixes

- fix(chat): show the Skill invoked row for skill prompts with a summary tooltip (https://github.com/stuarthopwood/refract/pull/1838)
- fix(tool-channel): report unknown outcome and allow 30 s for agent panel mutations (https://github.com/stuarthopwood/refract/pull/1936)
- fix(profile): Keyboard shortcuts list scrolls inside its dialog (https://github.com/stuarthopwood/refract/pull/1934)
- fix(settings): token guard changes reach running Sessions (https://github.com/stuarthopwood/refract/pull/1937)
- fix(security): clear open CodeQL alerts (https://github.com/stuarthopwood/refract/pull/1943)
- fix(usage): tool Cost share shows a percentage (#1845) (https://github.com/stuarthopwood/refract/pull/1933)

### Other

- chore(composer): trim comments in the #1812 live check (https://github.com/stuarthopwood/refract/pull/1923)
- test(chat): prove the Skill invoked row after a relaunch (#1817) (https://github.com/stuarthopwood/refract/pull/1924)
- docs(plan): file #1931 subagents card redesign epic (https://github.com/stuarthopwood/refract/pull/1932)
- docs(plan): mark Wave 1 and the CodeQL cleanup done (https://github.com/stuarthopwood/refract/pull/1944)

## v0.32.0 (2026-11-11)

### Features

- feat(chat): link GitHub issue and PR references with a hover card (https://github.com/stuarthopwood/refract/pull/1826)
- feat(usage): scope and range toggles in the Session usage panel (https://github.com/stuarthopwood/refract/pull/1786)
- feat(agent-sessions): OMP host tool channel and panel tools (https://github.com/stuarthopwood/refract/pull/1871)

### Fixes

- fix(token-guard): guard maintenance pause against resets and collapse warnings in place (https://github.com/stuarthopwood/refract/pull/1787)
- fix(sessions): refuse agent start while its worktree is being deleted (https://github.com/stuarthopwood/refract/pull/1785)
- fix(deps): bump vulnerable dependencies for Dependabot alerts (https://github.com/stuarthopwood/refract/pull/1902)
- fix(worktree): harden the worktree delete flow (https://github.com/stuarthopwood/refract/pull/1788)
- fix(sessions): route persistent error toasts through one assertive helper (https://github.com/stuarthopwood/refract/pull/1773)

### Other

- docs(plan): add #1839 and #1840 git panel issues (https://github.com/stuarthopwood/refract/pull/1841)
- docs(plan): add #1842 file explorer git actions (https://github.com/stuarthopwood/refract/pull/1843)
- docs(plan): add #1845 usage cost share bug (https://github.com/stuarthopwood/refract/pull/1846)
- docs(plan): add #1847 to #1852 usage and app-wide polish (https://github.com/stuarthopwood/refract/pull/1853)
- docs(plan): add #1854 to #1856 session list, chat image, and shortcuts fixes (https://github.com/stuarthopwood/refract/pull/1857)
- chore(readout): resolve card collision boundary in a layout effect; harden verify-700 script (https://github.com/stuarthopwood/refract/pull/1821)
- docs(plan): split #1304 into child issues (https://github.com/stuarthopwood/refract/pull/1863)
- docs(plan): add #1864 and #1865, fold #698 and #479 (https://github.com/stuarthopwood/refract/pull/1866)
- docs(agents): open and merge every PR through gh stack (https://github.com/stuarthopwood/refract/pull/1869)
- docs(plan): file #1867 stacked pull requests setting (https://github.com/stuarthopwood/refract/pull/1870)
- chore(deps-dev): bump vite from 7.3.6 to 7.3.7 in the npm_and_yarn group across 1 directory (https://github.com/stuarthopwood/refract/pull/1868)
- docs(plan): file #1872 to #1880 UI feedback (https://github.com/stuarthopwood/refract/pull/1881)
- docs(plan): file #1882 chart tooltips (https://github.com/stuarthopwood/refract/pull/1883)
- docs(agents): run git switch -c before gh stack init in a detached worktree (https://github.com/stuarthopwood/refract/pull/1884)
- docs(plan): file #1885 theme file schema (https://github.com/stuarthopwood/refract/pull/1886)
- docs(agent-sessions): record the real omp check for #1193 (https://github.com/stuarthopwood/refract/pull/1887)
- docs(plan): mark #1193 done and add #1888 (https://github.com/stuarthopwood/refract/pull/1889)
- docs(plan): file #1890 pause and stopped Sessions (https://github.com/stuarthopwood/refract/pull/1891)
- docs(plan): file #1892 starting notice blur (https://github.com/stuarthopwood/refract/pull/1893)
- docs(plan): file #1901 performance epic and children (https://github.com/stuarthopwood/refract/pull/1903)
- docs(plan): file #1918 Road to V1 epic (https://github.com/stuarthopwood/refract/pull/1919)
- docs(agents): lift the no-new-tests prototyping rule for V1 (https://github.com/stuarthopwood/refract/pull/1920)

## v0.31.0 (2026-11-09)

### Features

- feat(issues): focusable label overflow chip with tooltip (https://github.com/stuarthopwood/refract/pull/1772)
- feat(readiness): three-step stepper on launch failure and a larger logo (https://github.com/stuarthopwood/refract/pull/1825)
- feat(session-list): start list filters after three characters (https://github.com/stuarthopwood/refract/pull/1824)
- feat(readiness): horizontal three-step stepper on every launch (https://github.com/stuarthopwood/refract/pull/1830)

### Fixes

- fix(worktree): guard git readers against worktree deletion (https://github.com/stuarthopwood/refract/pull/1763)
- fix(pull-requests): make Merge the filled primary action in the PR header (https://github.com/stuarthopwood/refract/pull/1771)
- fix(worktree): match reaper process paths on a name boundary at both ends (https://github.com/stuarthopwood/refract/pull/1783)
- fix(chat): announce readout hover cards on keyboard focus (https://github.com/stuarthopwood/refract/pull/1782)
- fix(a11y): guard the chat card background contrast pair (https://github.com/stuarthopwood/refract/pull/1820)
- fix(pull-requests): render linked images in PR descriptions (https://github.com/stuarthopwood/refract/pull/1784)
- fix(chat): drop the card footer band so actions sit on the card (https://github.com/stuarthopwood/refract/pull/1823)

### Other

- docs(plan): add the built-in browser epic, API tool, and loading page polish (https://github.com/stuarthopwood/refract/pull/1805)
- refactor(ipc): extract repository lookup, remote and required-arg helpers (https://github.com/stuarthopwood/refract/pull/1770)
- chore(build): prune stale file-size baseline entries (https://github.com/stuarthopwood/refract/pull/1781)
- docs(plan): add filters, slash commands, prompt templates, hooks, docs site, and tests epic (https://github.com/stuarthopwood/refract/pull/1816)
- docs(plan): add #1817 and #1818 (https://github.com/stuarthopwood/refract/pull/1819)
- docs(plan): remove stray conflict marker (https://github.com/stuarthopwood/refract/pull/1822)
- docs(plan): add #1827 (https://github.com/stuarthopwood/refract/pull/1828)
- docs(plan): add the OMP 18.18 review row, #1831 and #1832 (https://github.com/stuarthopwood/refract/pull/1833)
- docs(plan): raise #1254 to p1 (https://github.com/stuarthopwood/refract/pull/1834)
- docs(plan): add #1835 pause subagents bug (https://github.com/stuarthopwood/refract/pull/1836)

## v0.30.0 (2026-11-09)

### Features

- feat(triage): four-level p0-p3 priority scheme (https://github.com/stuarthopwood/refract/pull/1720)
- feat(cache): add pnpm cache:sweep and warn on a large shared cargo target (https://github.com/stuarthopwood/refract/pull/1754)

### Fixes

- fix(triage): cap keyword fallback priority at p1 (https://github.com/stuarthopwood/refract/pull/1738)
- fix(readiness): warn only on OMP newer than the tested 18.17.x line (https://github.com/stuarthopwood/refract/pull/1755)
- fix(sessions): refuse resume and attach for archived sessions (https://github.com/stuarthopwood/refract/pull/1764)
- fix(settings): write token guard settings to OMP global config (https://github.com/stuarthopwood/refract/pull/1780)

### Other

- docs(plan): add 2026-11-06 follow-up issues (https://github.com/stuarthopwood/refract/pull/1737)
- chore(deps): bump actions-rust-lang/setup-rust-toolchain from 2.0.0 to 2.0.1 (https://github.com/stuarthopwood/refract/pull/1704)
- docs(plan): raise #3 built-in terminal to P0 (https://github.com/stuarthopwood/refract/pull/1739)
- docs(plan): add #1740-#1743 UI polish filings (https://github.com/stuarthopwood/refract/pull/1744)
- docs(plan): add #1745 header badge filing (https://github.com/stuarthopwood/refract/pull/1746)
- docs(plan): add #1747 expanded Ask answers filing (https://github.com/stuarthopwood/refract/pull/1748)
- docs(plan): add OMP 18.17.0 review row and #1749, #1750 (https://github.com/stuarthopwood/refract/pull/1751)
- docs(tokens): converge spec 121 with OMP 18.17.0 subagent budget (https://github.com/stuarthopwood/refract/pull/1752)
- docs(context): add batch glossary terms (https://github.com/stuarthopwood/refract/pull/1753)
- docs(plan): add #1756 Subagents card Stage collapse and title width (https://github.com/stuarthopwood/refract/pull/1757)
- docs(plan): add #1758 Tool targets setting (https://github.com/stuarthopwood/refract/pull/1759)
- docs(plan): add #1760 Session details card delay and click suppression (https://github.com/stuarthopwood/refract/pull/1761)
- docs(context): add Sweep term (https://github.com/stuarthopwood/refract/pull/1762)
- docs(plan): add #1765 live-apply token guard settings (https://github.com/stuarthopwood/refract/pull/1766)
- docs(plan): add #1767 token guard writes global config (https://github.com/stuarthopwood/refract/pull/1768)
- docs(design): Refract is the driver, OMP the engine (https://github.com/stuarthopwood/refract/pull/1769)
- docs(plan): add #1774 (https://github.com/stuarthopwood/refract/pull/1775)
- docs(plan): add #1776 (https://github.com/stuarthopwood/refract/pull/1777)
- docs(plan): add #1778 and raise #1169 to p1 (https://github.com/stuarthopwood/refract/pull/1779)
- docs(plan): raise #1155 to p1 and add #1789 (https://github.com/stuarthopwood/refract/pull/1790)
- docs(agents): allow new Rust tests while prototyping (https://github.com/stuarthopwood/refract/pull/1791)
- build(tauri): disable incremental and trim dev debug info to shrink the shared cargo cache (https://github.com/stuarthopwood/refract/pull/1792)

## v0.29.0 (2026-11-06)

### Features

- feat(usage): ingest Copilot CLI credits per session (https://github.com/stuarthopwood/refract/pull/1707)
- feat(notifications): sounds for session notifications and alarms (https://github.com/stuarthopwood/refract/pull/1710)
- feat(shell): zoom in, out and reset with Ctrl+=, Ctrl+- and Ctrl+0 (https://github.com/stuarthopwood/refract/pull/1718)
- feat(renderer): clearer, dismissible toasts with severity icons (https://github.com/stuarthopwood/refract/pull/1719)

### Fixes

- fix(chat): only short mid-turn narration collapses to a Note row (https://github.com/stuarthopwood/refract/pull/1695)
- fix(usage): show Loading until the first scan completes (https://github.com/stuarthopwood/refract/pull/1697)
- fix(sessions): add Start agent to the Session row menu (https://github.com/stuarthopwood/refract/pull/1696)
- fix(settings): say each call costs AI credits in the file-read limit tip (https://github.com/stuarthopwood/refract/pull/1699)
- fix(token-guard): collapse repeated warnings and pause shake after omp pauses maintenance (https://github.com/stuarthopwood/refract/pull/1698)
- fix(repositories): compute remote kind eagerly in repositories.add (https://github.com/stuarthopwood/refract/pull/1705)
- fix(chat): share a translucent card background for subagent and ask cards (https://github.com/stuarthopwood/refract/pull/1706)
- fix(readout): treat gh api fields, query strings and repo placeholders as PR writes (https://github.com/stuarthopwood/refract/pull/1708)
- fix(chat): do not draw virtual, ~ and UNC write targets as file links (https://github.com/stuarthopwood/refract/pull/1709)
- fix(sessions): refuse agent start while Session delete is in flight (https://github.com/stuarthopwood/refract/pull/1712)
- fix(chat): keep the Todo card closed while the session has no plan (https://github.com/stuarthopwood/refract/pull/1711)
- fix(readout): keep the subagents panel link out of the tab order (https://github.com/stuarthopwood/refract/pull/1713)
- fix(readout): finish the readout chip verify scripts and card refs (https://github.com/stuarthopwood/refract/pull/1714)
- fix(installer): brand NSIS header, sidebar and uninstaller icon (https://github.com/stuarthopwood/refract/pull/1717)

### Other

- docs(plan): mark the 2026-11-05 batch done (https://github.com/stuarthopwood/refract/pull/1694)
- docs(plan): mark #1658, #1663, #1678, #1680 done (https://github.com/stuarthopwood/refract/pull/1700)
- docs(plan): mark #1669 done, add #1701 and #1702 (https://github.com/stuarthopwood/refract/pull/1703)
- chore(tests): clean up Rust test temp dirs with tempfile (https://github.com/stuarthopwood/refract/pull/1715)
- chore(renderer): remove Electron-only leftovers (https://github.com/stuarthopwood/refract/pull/1716)

## v0.28.0 (2026-11-05)

### Features

- feat(token-guard): cut prompt cache writes (https://github.com/stuarthopwood/refract/pull/1684)
- feat(chat): mute inline code chips in chat messages (https://github.com/stuarthopwood/refract/pull/1688)
- feat(1646): NumberField muted chevron step buttons with an 8px gap (https://github.com/stuarthopwood/refract/pull/1685)
- feat(ui): fainter brand watermark with holiday glyph in transcripts (https://github.com/stuarthopwood/refract/pull/1689)
- feat(chat): render OMP command output as Markdown with a usage card (https://github.com/stuarthopwood/refract/pull/1690)
- feat(chat): subagents card tree rail with elbows (https://github.com/stuarthopwood/refract/pull/1692)

### Fixes

- fix(1651): remove the border from the Paused card (https://github.com/stuarthopwood/refract/pull/1686)
- fix(usage): start ingest at app launch (https://github.com/stuarthopwood/refract/pull/1687)
- fix(chat): keep async task subagents running after spawn (https://github.com/stuarthopwood/refract/pull/1691)
- fix(usage): re-ingest session files rewritten past the first 256 bytes (https://github.com/stuarthopwood/refract/pull/1693)

### Other

- docs(plan): mark batch of 10 done (https://github.com/stuarthopwood/refract/pull/1677)
- docs(plan): add #1678 (https://github.com/stuarthopwood/refract/pull/1679)
- docs(plan): add #1680 (https://github.com/stuarthopwood/refract/pull/1681)
- docs(plan): add #1682 (https://github.com/stuarthopwood/refract/pull/1683)

## v0.27.0 (2026-11-04)

### Features

- feat(chat): render tool row targets as shared inline-code chips (https://github.com/stuarthopwood/refract/pull/1645)
- feat(usage): averages section (https://github.com/stuarthopwood/refract/pull/1643)
- feat(settings): optimise token usage button (https://github.com/stuarthopwood/refract/pull/1661)
- feat(chat): header badge tracks Session-written PRs and issues (https://github.com/stuarthopwood/refract/pull/1644)
- feat(themes): six new themes (https://github.com/stuarthopwood/refract/pull/1653)
- feat(lists): refresh PR and issue lists after a merge, close or Session write (https://github.com/stuarthopwood/refract/pull/1675)

### Fixes

- fix(chat): line up transcript row chevrons with an in-row action gutter (https://github.com/stuarthopwood/refract/pull/1674)
- fix(usage): show Project for worktree and scratch cwds (https://github.com/stuarthopwood/refract/pull/1676)

### Other

- docs(plan): file #1641 (stale verify scripts) (https://github.com/stuarthopwood/refract/pull/1642)
- docs(remote): spike OMP /collab over RPC and security assessment (https://github.com/stuarthopwood/refract/pull/1649)
- docs(plan): file #1646, #1647 and #1648 (number field, watermark, command output) (https://github.com/stuarthopwood/refract/pull/1650)
- docs(plan): file #1651 (pause card border) (https://github.com/stuarthopwood/refract/pull/1652)
- docs(plan): block #1639 on OMP RPC collab (#18079) (https://github.com/stuarthopwood/refract/pull/1654)
- docs(plan): add usage credit gap issues #1655 to #1658 (https://github.com/stuarthopwood/refract/pull/1659)
- chore(config): hide off-topic skills in Refract sessions (https://github.com/stuarthopwood/refract/pull/1660)
- docs(plan): add #1663 and #1664 (https://github.com/stuarthopwood/refract/pull/1665)
- docs(plan): add #1666 (https://github.com/stuarthopwood/refract/pull/1667)
- docs(plan): promote #1304 to P0 (https://github.com/stuarthopwood/refract/pull/1668)
- docs(plan): add #1669 (https://github.com/stuarthopwood/refract/pull/1670)
- chore(verify): repair stale verify scripts after batch 2 polish (https://github.com/stuarthopwood/refract/pull/1662)
- docs(plan): add #1672 (https://github.com/stuarthopwood/refract/pull/1673)

## Unreleased

### Features

- feat(lists): PR list, Issues list and Home counts refresh quietly after a merge or close in the app or by a Session agent, through a `github:changed` event (#1589)
- fix(chat): every transcript row's chevron lines up in one column: the action gutter now sits inside each expandable row's hover surface, so tool rows no longer end 28px short of thought, note and asked-user rows, and the hover fill covers the full row (#1612, https://github.com/stuarthopwood/refract/pull/1674)
- feat(themes): six new themes, the first light ones: Light, Light (warm paper), Light (high contrast), Lagoon, Amethyst and Hearth (#1590, https://github.com/stuarthopwood/refract/pull/1653)
- feat(cache): `pnpm cache:sweep` prunes shared cargo target artefacts unused for 7+ days (pinned cargo-sweep, refuses while a build holds the lock); `pnpm ci:local` warns when the target passes 10 GB and defaults `CARGO_INCREMENTAL=0` (#1736, https://github.com/stuarthopwood/refract/pull/1754)

### Bug Fixes

- fix(usage): worktree and scratch cwds show their Project (or one **Other** row) in every Usage section and the Project filter, and session folders without a cwd are matched too; stored rows are relabelled in place (#1571)

## v0.26.0 (2026-11-03)

### Features

- feat(ui): palette search field and icons, collapsible session filter (https://github.com/stuarthopwood/refract/pull/1634)

### Fixes

- fix(ui): list-row kebab inside the card and ToggleGroup review verdicts (https://github.com/stuarthopwood/refract/pull/1632)
- fix(chat): themed alarm time field, role card tints, Session click opens chat (https://github.com/stuarthopwood/refract/pull/1633)
- fix(chat): polish status icon, link copy button and ask card footer (https://github.com/stuarthopwood/refract/pull/1631)

### Other

- docs(plan): mark batch 2 polish rows done (https://github.com/stuarthopwood/refract/pull/1635)

## v0.25.0 (2026-11-03)

### Features

- feat(chat): chat navigation map and one 6px scrollbar token (#1541, #1542) (https://github.com/stuarthopwood/refract/pull/1628)
- feat(settings): role picker Main group, role badges, agent wording (#1549, #1550, #1551) (https://github.com/stuarthopwood/refract/pull/1627)

### Other

- docs(plan): file #1621 (restart during delete race) (https://github.com/stuarthopwood/refract/pull/1625)
- style(ui): rail icons, small Switch, Budget border (#1557, #1558, #1566) (https://github.com/stuarthopwood/refract/pull/1626)
- style(ui): list cards use a surface-subtle fill, no border (#1560) (https://github.com/stuarthopwood/refract/pull/1629)
- style(ui): ghost buttons app-wide (#1564) (https://github.com/stuarthopwood/refract/pull/1630)

## v0.24.0 (2026-11-03)

### Features

- feat(settings): Settings > Advanced percent thresholds, number fields, plain copy and impact warnings (https://github.com/stuarthopwood/refract/pull/1601)
- feat(sessions): delete Session in the background (https://github.com/stuarthopwood/refract/pull/1609)

### Fixes

- fix(ui): polish batch (#1597, #1596, #1598, #1585) (https://github.com/stuarthopwood/refract/pull/1608)

### Other

- docs(plan): file #1579-#1581 advanced settings token items (p1) (https://github.com/stuarthopwood/refract/pull/1582)
- docs(plan): file #1583 tool row target chips (p1) (https://github.com/stuarthopwood/refract/pull/1584)
- docs(plan): file #1585 todo mute after current (p1) (https://github.com/stuarthopwood/refract/pull/1586)
- docs(plan): file #1587 session-touched PR and issue badge (p1) (https://github.com/stuarthopwood/refract/pull/1588)
- docs(plan): file #1589-#1591 list refresh, themes, background delete (https://github.com/stuarthopwood/refract/pull/1592)
- docs(plan): amend #1583 with chat tool row indentation fixes (https://github.com/stuarthopwood/refract/pull/1593)
- docs(plan): file #1594 command palette search field and icons (p1) (https://github.com/stuarthopwood/refract/pull/1595)
- docs(plan): file #1596-#1598 and amend #137 (select accent, stopped icon, status bar, settings logo) (https://github.com/stuarthopwood/refract/pull/1599)
- docs(plan): amend #1564 ghost buttons to cover shared outline defaults (https://github.com/stuarthopwood/refract/pull/1600)
- docs(plan): Settings > Advanced batch done (#1553, #1555, #1579, #1580) (https://github.com/stuarthopwood/refract/pull/1602)
- docs(plan): file #1603 and amend #1304 (session click switch, agent session control) (https://github.com/stuarthopwood/refract/pull/1604)
- docs(plan): file #1605 and #1606 (chat copy link button, ask card footer and hints) (https://github.com/stuarthopwood/refract/pull/1607)
- docs(plan): file #1610 (session list filter behind a funnel icon) (https://github.com/stuarthopwood/refract/pull/1611)
- docs(plan): file #1612 (align transcript row chevrons) (https://github.com/stuarthopwood/refract/pull/1613)
- docs(plan): file #1614 and amend #1612 (row menus inside the hover surface) (https://github.com/stuarthopwood/refract/pull/1615)
- docs(plan): file #1616 (themed alarm TimeField) (https://github.com/stuarthopwood/refract/pull/1617)
- docs(plan): amend #1560 list cards with a resting surface-subtle fill (https://github.com/stuarthopwood/refract/pull/1618)
- docs(plan): file #1619 (status line state icon) (https://github.com/stuarthopwood/refract/pull/1620)

## v0.23.0 (2026-11-02)

### Features

- feat(au): composer working-mode menu (Interactive, Plan, Grill, Away) (https://github.com/stuarthopwood/refract/pull/1574)

### Other

- style(av): one option-button and tab look app-wide (https://github.com/stuarthopwood/refract/pull/1570)
- docs(plan): file #1571 usage project labels (p1) (https://github.com/stuarthopwood/refract/pull/1572)
- docs(plan): amend #1571 to cover the usage project filter (https://github.com/stuarthopwood/refract/pull/1573)
- docs(plan): file #1575 review dialog verdict picker (p1) (https://github.com/stuarthopwood/refract/pull/1576)
- docs(plan): file #1577 composer role cards (p1) (https://github.com/stuarthopwood/refract/pull/1578)

## v0.22.0 (2026-11-02)

### Features

- feat(design): design sweep leftovers (https://github.com/stuarthopwood/refract/pull/1535)
- feat(at): token guard read and todo defaults, prewalk and plan mode settings (https://github.com/stuarthopwood/refract/pull/1563)

### Fixes

- fix(holiday): holiday touches follow-ups (https://github.com/stuarthopwood/refract/pull/1537)
- fix(watermark): brand watermark follow-ups (https://github.com/stuarthopwood/refract/pull/1539)
- fix(composer): context menu follow-ups (https://github.com/stuarthopwood/refract/pull/1540)

### Other

- docs(plan): place #1541 and #1542 scrollbar polish (https://github.com/stuarthopwood/refract/pull/1543)
- chore(skills): add compare-token-usage skill for Refract sessions (https://github.com/stuarthopwood/refract/pull/1544)
- docs(plan): add P0 rows for #1545 and #695 (https://github.com/stuarthopwood/refract/pull/1546)
- docs(plan): add P1 row for #433 working-mode menu (https://github.com/stuarthopwood/refract/pull/1547)
- docs(plan): amend #1302 option buttons and tabs to one look (p1) (https://github.com/stuarthopwood/refract/pull/1548)
- docs(plan): file #1549, #1550, #1551 role picker and OMP wording (p1) (https://github.com/stuarthopwood/refract/pull/1552)
- docs(plan): file #1553 compaction thresholds as a percentage (p1) (https://github.com/stuarthopwood/refract/pull/1554)
- docs(plan): file #1555 Settings Advanced descriptions (p1) (https://github.com/stuarthopwood/refract/pull/1556)
- docs(plan): file #1557 rail icon colour and #1558 small switch (p1) (https://github.com/stuarthopwood/refract/pull/1559)
- docs(plan): file #1560 Home borderless list cards (p1) (https://github.com/stuarthopwood/refract/pull/1561)
- docs(plan): file #1564 ghost buttons app-wide (p1) (https://github.com/stuarthopwood/refract/pull/1565)

## v0.21.0 (2026-10-31)

### Features

- feat(sessions): new session from an issue or pull request with a write-access-gated kickoff (https://github.com/stuarthopwood/refract/pull/1517)

### Fixes

- fix(gate-leftovers): harden updater install log and spec 090 leftovers (https://github.com/stuarthopwood/refract/pull/1522)
- fix(ui): spec 088 UI polish leftovers (https://github.com/stuarthopwood/refract/pull/1523)
- fix(issues): issue and pull request list follow-ups (https://github.com/stuarthopwood/refract/pull/1526)
- fix(chat): header PR badge follow-ups (https://github.com/stuarthopwood/refract/pull/1528)
- fix(palette): palette slice 2 follow-ups (UK Backslash chord, repo labels) (https://github.com/stuarthopwood/refract/pull/1529)
- fix(themes): spec 086 gate leftovers (https://github.com/stuarthopwood/refract/pull/1531)

### Other

- refactor(composer-focus): shared input-with-action and focus follow-ups (https://github.com/stuarthopwood/refract/pull/1516)
- refactor(gate-leftovers): centralise disabled button styling and spec 091 leftovers (https://github.com/stuarthopwood/refract/pull/1519)
- chore(design): gate-script residual limits (https://github.com/stuarthopwood/refract/pull/1532)

## v0.20.0 (2026-10-31)

### Features

- feat(chat-header): PR and issue badges with pinned right-pane panels (https://github.com/stuarthopwood/refract/pull/1512)

### Fixes

- fix(gate-leftovers): spec 085 and 087 gate follow-ups (https://github.com/stuarthopwood/refract/pull/1505)
- fix(gate-leftovers): updater hand-off, spellcheck and suspect-window follow-ups (https://github.com/stuarthopwood/refract/pull/1506)
- fix(issues): New issue title, cross-Project PR count and list follow-ups (https://github.com/stuarthopwood/refract/pull/1509)
- fix(composer-focus): stop-banner focus handoff and masked extension secret input (https://github.com/stuarthopwood/refract/pull/1510)
- fix(composer): Tab indents, Ctrl+M focus toggle and list continuation (https://github.com/stuarthopwood/refract/pull/1513)

## v0.19.0 (2026-10-31)

### Features

- feat(design): derive Mermaid, Shiki and scrollbar colours from theme tokens (https://github.com/stuarthopwood/refract/pull/1493)
- feat(gate-followups): spec 068 and 070 gate follow-ups for usage, roster, session list and settings (https://github.com/stuarthopwood/refract/pull/1496)
- feat(themes): theme contrast gate covers derived tokens, shared theme entries and row menu fixes (https://github.com/stuarthopwood/refract/pull/1498)
- feat(ui): PR and issue detail header polish, invalid field ring and shared select defaults (https://github.com/stuarthopwood/refract/pull/1502)

### Fixes

- fix(gate-leftovers): reason tooltips on disabled buttons and spec 082 Lows (https://github.com/stuarthopwood/refract/pull/1494)

### Other

- chore(design): harden literal-colour and comment-density gates (https://github.com/stuarthopwood/refract/pull/1500)

## v0.18.0 (2026-10-31)

### Features

- feat(design): icon buttons, hit targets and translucent tokens (#579) (https://github.com/stuarthopwood/refract/pull/1475)
- feat(profile): finish profile menu and account management (spec 008) (https://github.com/stuarthopwood/refract/pull/1478)
- feat(theming): custom theme files, contrast warnings and reset (#458) (https://github.com/stuarthopwood/refract/pull/1480)
- feat(design): design sweep slices D-F (https://github.com/stuarthopwood/refract/pull/1483)
- feat(design): per-element theme tokens and theme leftovers (https://github.com/stuarthopwood/refract/pull/1487)

### Fixes

- fix(chat): gate follow-ups for specs 075, 076 and 008 (https://github.com/stuarthopwood/refract/pull/1484)
- fix(gate-leftovers): close #1481 and #1482 gate leftovers (https://github.com/stuarthopwood/refract/pull/1489)

### Other

- refactor(ui): migrate remaining confirm dialogs and polish transcript menus (https://github.com/stuarthopwood/refract/pull/1471)
- chore(design): enforce no literal colours in the renderer (https://github.com/stuarthopwood/refract/pull/1490)

## v0.17.0 (2026-10-30)

### Features

- feat(filters): issue label filter, session usage panel and advisor roster (https://github.com/stuarthopwood/refract/pull/1455)
- feat(chat): transcript context menus for messages, code, tools and diagrams (https://github.com/stuarthopwood/refract/pull/1456)
- feat(chat): composer alarm clock, Advisor tag sizing and Subagent role label (https://github.com/stuarthopwood/refract/pull/1458)
- feat(chat): alarm clock polish, border-only subagent chain card, stable fs watch test (https://github.com/stuarthopwood/refract/pull/1464)

### Fixes

- fix(chat): Subagents chain card treatment and settled Stage status (https://github.com/stuarthopwood/refract/pull/1460)

### Other

- refactor(ui): shared InlineStatus and ConfirmAlertDialog for status text and confirm dialogs (https://github.com/stuarthopwood/refract/pull/1462)
- docs(plan): OMP 18.14.0 review and re-verify (https://github.com/stuarthopwood/refract/pull/1465)

## v0.16.0 (2026-10-30)

### Features

- feat(palette): command palette on a shared action registry (https://github.com/stuarthopwood/refract/pull/1415)
- feat(palette): move menus and chords onto the action registry (https://github.com/stuarthopwood/refract/pull/1440)

### Fixes

- fix(chat): Previous past Notes, suspect context window warning, Usage spacing (https://github.com/stuarthopwood/refract/pull/1442)
- fix(pull-requests): detail and filter polish for pull requests and issues (https://github.com/stuarthopwood/refract/pull/1444)
- fix(session-list): session list and settings polish (https://github.com/stuarthopwood/refract/pull/1447)
- fix(ui): app-wide polish for pickers, fields, buttons and chrome (https://github.com/stuarthopwood/refract/pull/1450)
- fix(updater): loud install hand-off, composer spelling, Question card polish (https://github.com/stuarthopwood/refract/pull/1451)
- fix(git): give diff_stat tests a 30 s budget under parallel load (https://github.com/stuarthopwood/refract/pull/1453)

### Other

- chore(renderer): cut src/renderer and src/shared comments to why-only (#1322) (https://github.com/stuarthopwood/refract/pull/1384)
- docs(plan): add top chrome issue #1385 (https://github.com/stuarthopwood/refract/pull/1386)
- docs(plan): add action buttons issue #1387 (https://github.com/stuarthopwood/refract/pull/1388)
- docs(plan): add PR view dividers issue #1389 (https://github.com/stuarthopwood/refract/pull/1390)
- docs(plan): add picker width issue #1391 (https://github.com/stuarthopwood/refract/pull/1392)
- docs(plan): add hide merged PR actions issue #1393 (https://github.com/stuarthopwood/refract/pull/1394)
- docs(plan): add #1395 quiet text fields line (https://github.com/stuarthopwood/refract/pull/1396)
- docs(plan): add #1397 copy link icon line (https://github.com/stuarthopwood/refract/pull/1398)
- docs(plan): add #1399 and #1400 select picker lines (https://github.com/stuarthopwood/refract/pull/1401)
- docs(plan): add #1402 session usage panel line (https://github.com/stuarthopwood/refract/pull/1403)
- docs(plan): add #1404 and #1405 context menu lines (https://github.com/stuarthopwood/refract/pull/1406)
- docs(plan): add #1407 usage section spacing line (https://github.com/stuarthopwood/refract/pull/1408)
- docs(plan): add #1409 advisor roster line (https://github.com/stuarthopwood/refract/pull/1410)
- docs(plan): add #1411 context window warning line (https://github.com/stuarthopwood/refract/pull/1412)
- docs(plan): add #1413 previous message note line (https://github.com/stuarthopwood/refract/pull/1414)
- docs(plan): add #1416 hidden toggle line, correct #1413 cause (https://github.com/stuarthopwood/refract/pull/1417)
- docs(plan): add #1418 session card ghost buttons line (https://github.com/stuarthopwood/refract/pull/1419)
- docs(plan): add #1420 reveal action wording line (https://github.com/stuarthopwood/refract/pull/1421)
- docs(plan): add #1422 header hover line (https://github.com/stuarthopwood/refract/pull/1423)
- docs(plan): add #1424 appearance autosave line (https://github.com/stuarthopwood/refract/pull/1425)
- docs(plan): add #1426 composer clock alarms line (https://github.com/stuarthopwood/refract/pull/1427)
- docs(plan): add #1428-#1437 UI feedback batch lines (https://github.com/stuarthopwood/refract/pull/1438)

## v0.15.0 (2026-10-30)

### Features

- feat(chat): pause mode (#477) (https://github.com/stuarthopwood/refract/pull/1354)
- feat(pull-requests): cross-Project Pull requests view on the shared list shell (https://github.com/stuarthopwood/refract/pull/1357)
- feat(ui): subtle enter-only switching animations app-wide (https://github.com/stuarthopwood/refract/pull/1362)
- feat(session-list): Home view with needs-you, recent, PRs, issues and tidy-up (https://github.com/stuarthopwood/refract/pull/1364)
- feat(usage): usage.db ingest, rollups and usage IPC (slice 1 of 2) (https://github.com/stuarthopwood/refract/pull/1366)
- feat(usage): usage view (slice 2 of 2) (https://github.com/stuarthopwood/refract/pull/1367)
- feat(holidays): Bonfire Night, Christmas, New Year, Star Wars Day and Pi Day (#1048) (https://github.com/stuarthopwood/refract/pull/1375)
- feat(composer): right-click context menu with Cut, Copy, Paste, Paste as plain text, Select all (https://github.com/stuarthopwood/refract/pull/1379)
- feat(themes): display-profile luminance audit script (#553) (https://github.com/stuarthopwood/refract/pull/1382)

### Fixes

- fix(ui): move Approval pill and Model picker onto the shared radio mark (https://github.com/stuarthopwood/refract/pull/1359)
- fix(sessions): Manage sessions reuses the shared Session row (#934) (https://github.com/stuarthopwood/refract/pull/1372)

### Other

- chore(settings): live-verify the brand watermark (#406) (https://github.com/stuarthopwood/refract/pull/1365)
- chore(gates): add the why-only comment rule and check:comment-density gate (#1322) (https://github.com/stuarthopwood/refract/pull/1371)
- chore(rust): cut src-tauri comments to why-only (#1322) (https://github.com/stuarthopwood/refract/pull/1376)
- chore(scripts): cut scripts comments to why-only (#1322) (https://github.com/stuarthopwood/refract/pull/1378)

## v0.14.0 (2026-10-30)

### Features

- feat(session-list): hide a Session without archiving it (#748) (https://github.com/stuarthopwood/refract/pull/1329)
- feat(chat): degraded-only RPC slow and agent memory readouts (https://github.com/stuarthopwood/refract/pull/1334)
- feat(session-list): agents button with a running count on each Session row (#507) (https://github.com/stuarthopwood/refract/pull/1336)
- feat(chat): non-agent row verb emphasis and Tight/Compact/Comfy row density (#1300) (https://github.com/stuarthopwood/refract/pull/1340)
- feat(session-list): report an issue from the repository menu (#503) (https://github.com/stuarthopwood/refract/pull/1342)
- feat(chat): live Markdown styling in the composer (#1170) (https://github.com/stuarthopwood/refract/pull/1344)
- feat(chat): shake actions on the Context usage readout (#506) (https://github.com/stuarthopwood/refract/pull/1345)
- feat(session-list): issues page and GitHub tools block (#504) (https://github.com/stuarthopwood/refract/pull/1346)
- feat(chat): theme tokens for Markdown, syntax and Mermaid from each theme's accent (https://github.com/stuarthopwood/refract/pull/1348)
- feat(chat): ghost Copy button and context menus on chat links (https://github.com/stuarthopwood/refract/pull/1350)
- feat(session-list): add project flyout and clone from GitHub (#867) (https://github.com/stuarthopwood/refract/pull/1352)
- feat(session-list): rename Repository to Project in UI text (#867) (https://github.com/stuarthopwood/refract/pull/1355)

### Fixes

- fix(chat): retune watermark and Halloween opacity to 1.6:1, show Compacting for manual /compact (https://github.com/stuarthopwood/refract/pull/1338)

## v0.13.0 (2026-10-29)

### Features

- feat(ui): app-wide design tokens (wave 1) (https://github.com/stuarthopwood/refract/pull/1303)
- feat(explorer): right pane resize and surface, rail sizing, row actions, git colours (https://github.com/stuarthopwood/refract/pull/1309)
- feat(settings): grouped Settings pages, Advanced, role colours, text sizes (https://github.com/stuarthopwood/refract/pull/1312)
- feat(sessions): session list wave 2 (status style, project colour, group headers, manage sessions) (https://github.com/stuarthopwood/refract/pull/1313)
- feat(composer): shared ComposerBox, queued panel, split Approve, Ask and remember, background agents banner (https://github.com/stuarthopwood/refract/pull/1318)
- feat(pull-requests): timeline restyle, rich comment editor and Checks section (https://github.com/stuarthopwood/refract/pull/1320)
- feat(chat): wave 3 chat transcript bundle (retry, banners, tool rows, focus tint) (https://github.com/stuarthopwood/refract/pull/1321)
- feat(chat): chat navigation — step, outline, find and scrollbar map (https://github.com/stuarthopwood/refract/pull/1324)
- feat(chat): show the user's GitHub avatar on their messages (https://github.com/stuarthopwood/refract/pull/1327)

### Fixes

- fix(agents): trust the OS certificate store at every agent start (https://github.com/stuarthopwood/refract/pull/1319)
- fix(halloween): keep artwork out of the text column, fade bats on pause, harden verify script (https://github.com/stuarthopwood/refract/pull/1326)

### Other

- docs(plan): OMP 18.13.3 review row (https://github.com/stuarthopwood/refract/pull/1297)
- docs(plan): add watermark opacity polish issue #1298 (https://github.com/stuarthopwood/refract/pull/1299)
- docs(plan): add chat row density issue #1300 (https://github.com/stuarthopwood/refract/pull/1301)
- docs(plan): file #1304 child Sessions and add the Child Session term (https://github.com/stuarthopwood/refract/pull/1305)
- docs(plan): pause mode, command palette, chat tree, new session from issue (https://github.com/stuarthopwood/refract/pull/1311)
- docs(plan): chat header PR and issue badges (#1315) (https://github.com/stuarthopwood/refract/pull/1316)
- docs(plan): comment cull and comment-density gate (#1322) (https://github.com/stuarthopwood/refract/pull/1323)
- docs(plan): file #1331 Usage view and ADR 0006 (https://github.com/stuarthopwood/refract/pull/1332)

## v0.12.1 (2026-10-28)

### Fixes

- fix(worktree): diff_stat no longer follows symlinks outside the worktree (https://github.com/stuarthopwood/refract/pull/1280)
- fix(chat): Stop returns queued messages to the composer (https://github.com/stuarthopwood/refract/pull/1281)
- fix(settings): keep focused reasoning radio mounted (#1127) (https://github.com/stuarthopwood/refract/pull/1282)
- fix(file-explorer): show keyboard focus ring on tree and preview (https://github.com/stuarthopwood/refract/pull/1288)
- fix(delete): honest wording and success on retry after a partial delete (https://github.com/stuarthopwood/refract/pull/1290)
- fix(updates): Update now counts live agents, verifies before quit, guards double quit (https://github.com/stuarthopwood/refract/pull/1291)
- fix(chat): refocus composer when Stop unmounts at turn end (https://github.com/stuarthopwood/refract/pull/1292)
- fix(delete): bound delete lock waits and use worktree-busy code (https://github.com/stuarthopwood/refract/pull/1293)

### Other

- docs: wave 1 tokens grill outcomes (https://github.com/stuarthopwood/refract/pull/1277)
- docs(plan): place #1283 and #1284 in wave 3; note #839 and #1267 amendments (https://github.com/stuarthopwood/refract/pull/1286)
- docs(plan): note #1287 beside #1284 in wave 3 (https://github.com/stuarthopwood/refract/pull/1289)

## v0.12.0 (2026-10-28)

### Features

- feat(right-pane): drag to rearrange rail buttons with keyboard alternative and new default order (https://github.com/stuarthopwood/refract/pull/1244)
- feat(chat): show attached images in the user message bubble (https://github.com/stuarthopwood/refract/pull/1245)
- feat(chat): collapse mid-turn assistant prose to a Note row (https://github.com/stuarthopwood/refract/pull/1261)
- feat(chat): accent, shimmer and larger composer status text (https://github.com/stuarthopwood/refract/pull/1257)
- feat(chat): remove banner timer, make finished turn totals optional (https://github.com/stuarthopwood/refract/pull/1264)
- feat(chat): show AI credits and plan usage in the Context usage readout (https://github.com/stuarthopwood/refract/pull/1263)
- feat(ui): Geist and Geist Mono defaults with lighter weight scale (https://github.com/stuarthopwood/refract/pull/1266)
- feat(ui): move the app to an 8px spacing grid (https://github.com/stuarthopwood/refract/pull/1269)

### Fixes

- fix(holiday): lift Halloween artwork to 3:1 and keep bat flight countdown across pauses (https://github.com/stuarthopwood/refract/pull/1255)
- fix(chat): split chip label first line on CR so CRLF pastes survive keystrokes (https://github.com/stuarthopwood/refract/pull/1259)

### Other

- docs(plan): add Halloween artwork visibility polish issue (https://github.com/stuarthopwood/refract/pull/1234)
- docs(plan): add #1235 and #1236, index #1233 (https://github.com/stuarthopwood/refract/pull/1237)
- docs(plan): add #1238 AI credits in context usage chip (https://github.com/stuarthopwood/refract/pull/1239)
- docs(plan): amend #1238 to the individual Copilot plan allowance (https://github.com/stuarthopwood/refract/pull/1240)
- docs(plan): note keystroke trigger on #1235 row (https://github.com/stuarthopwood/refract/pull/1241)
- docs(plan): add #1242 composer status text row (https://github.com/stuarthopwood/refract/pull/1243)
- docs(plan): add #1246 Geist and lighter weight scale row (https://github.com/stuarthopwood/refract/pull/1247)
- docs(plan): amend #1246 row with code ligatures default and toggle (https://github.com/stuarthopwood/refract/pull/1249)
- docs(plan): add #1250 row and mark session UI polish issues p1 (https://github.com/stuarthopwood/refract/pull/1251)
- docs(plan): add #1252 spacing 8px grid row (https://github.com/stuarthopwood/refract/pull/1253)
- docs(plan): record the 2026-10-28 P2 triage (https://github.com/stuarthopwood/refract/pull/1274)
- docs(plan): raise UI polish and design issues to p1 (https://github.com/stuarthopwood/refract/pull/1275)

## v0.11.0 (2026-10-26)

### Features

- feat(1208): lighter font weights and sentence-case action verbs (https://github.com/stuarthopwood/refract/pull/1223)
- feat(chat): tool-row icons, intent labels and raw-id tooltips (#469) (https://github.com/stuarthopwood/refract/pull/1227)
- feat(right-pane): collapse toggle, Ctrl+Shift+B, rail count badges and persistence (#538) (https://github.com/stuarthopwood/refract/pull/1231)
- feat(526): Session row Activity line with Plain/Playful activity text (https://github.com/stuarthopwood/refract/pull/1230)

### Other

- docs(plan): start #1208 and mark closed Priority order rows done (https://github.com/stuarthopwood/refract/pull/1221)
- docs(plan): fold the OMP to Advanced Settings rework into #714 (https://github.com/stuarthopwood/refract/pull/1222)
- docs(plan): #1208 done (PR #1223); place #1224 (https://github.com/stuarthopwood/refract/pull/1225)
- docs: trim AGENTS.md startup context (https://github.com/stuarthopwood/refract/pull/1228)
- docs: make CLAUDE.md import AGENTS.md (https://github.com/stuarthopwood/refract/pull/1229)

## v0.10.0 (2026-10-26)

### Breaking changes

- feat(1212)!: token guard launch overlay, shake, hand off and Refract rules (https://github.com/stuarthopwood/refract/pull/1215)

### Features

- feat(687): current-work banner above the composer (https://github.com/stuarthopwood/refract/pull/1202)
- feat(1205): open stopped Sessions without starting the agent (https://github.com/stuarthopwood/refract/pull/1218)

### Fixes

- fix(802): two vertical scrollbars in the Side chat panel when the answer is taller than the pane (https://github.com/stuarthopwood/refract/pull/1014)
- fix(release): drop inherited PSMODULEPATH case variants before the signature check (https://github.com/stuarthopwood/refract/pull/1192)
- fix(1200): contain sr-only alert so long PRs no longer scroll the document (https://github.com/stuarthopwood/refract/pull/1217)

### Other

- docs(plan): raise #513 to p1 (https://github.com/stuarthopwood/refract/pull/1191)
- chore(deps): bump actions/setup-node from 7.0.0 to 7.1.0 (https://github.com/stuarthopwood/refract/pull/890)
- docs(plan): place #1193 and #1194 (https://github.com/stuarthopwood/refract/pull/1195)
- docs(plan): place #915 and #1196 (https://github.com/stuarthopwood/refract/pull/1197)
- docs(plan): place #1198, #1199 and #1200; amend #915 and #1196 (https://github.com/stuarthopwood/refract/pull/1201)
- docs(plan): place #1203, #1204 and #1205 (https://github.com/stuarthopwood/refract/pull/1206)
- docs(plan): raise #1205 to p1 at priority 2 (https://github.com/stuarthopwood/refract/pull/1207)
- docs(plan): place #1208 before #469 (https://github.com/stuarthopwood/refract/pull/1209)
- docs(plan): place #1210 (https://github.com/stuarthopwood/refract/pull/1211)
- docs(plan): place P0 #1212 token guard first (https://github.com/stuarthopwood/refract/pull/1213)

## v0.9.0 (2026-10-22)

### Features

- feat(design-system): one selected-item style + Explorer text/icon tone (https://github.com/stuarthopwood/refract/pull/1153)
- feat(pull-requests): RAG check colours, State select height, state-only reason line, Open on GitHub button (https://github.com/stuarthopwood/refract/pull/1154)
- feat(chat): agent-to-agent line styling, /models command, delete-wait timeout (https://github.com/stuarthopwood/refract/pull/1161)
- feat(composer): image-only send, context-usage gradient, live branch label (https://github.com/stuarthopwood/refract/pull/1162)
- feat(chat): close-pane chat glyph and ghost New conversation button (https://github.com/stuarthopwood/refract/pull/1167)
- feat(installer): optional desktop shortcut on the finish page (https://github.com/stuarthopwood/refract/pull/1172)
- feat(updates): periodic check, background download and restart to update (https://github.com/stuarthopwood/refract/pull/1174)
- feat(rm): queue role, model and thinking changes while a turn runs (#766 part A) (https://github.com/stuarthopwood/refract/pull/1183)
- feat(rm): combined Role·Model pill, one switcher and Ctrl+R role cycling (#766 part B) (https://github.com/stuarthopwood/refract/pull/1187)
- feat(omp): OMP settings guard resets drifted token-cost settings (#1184) (https://github.com/stuarthopwood/refract/pull/1189)

### Fixes

- perf(chat): memoise transcript rows and markdown (https://github.com/stuarthopwood/refract/pull/1177)
- fix(worktrees): remove pnpm node_modules junctions before git worktree remove (https://github.com/stuarthopwood/refract/pull/1182)

### Other

- docs(plan): file #1155 chat item references with hover card (https://github.com/stuarthopwood/refract/pull/1156)
- docs(plan): 2026-10-22 priority review and p1 order (https://github.com/stuarthopwood/refract/pull/1160)
- docs(plan): working rule 13 director model and 2026-10-22 token-cost decisions (https://github.com/stuarthopwood/refract/pull/1166)
- docs(plan): place #1169 and #1170 (https://github.com/stuarthopwood/refract/pull/1171)
- chore(worktrees): add pnpm worktrees:reap and the post-merge reap step (https://github.com/stuarthopwood/refract/pull/1179)
- docs(plan): place #1184 OMP settings guard at priority 3 (https://github.com/stuarthopwood/refract/pull/1185)

## v0.8.0 (2026-10-21)

### Features

- feat(chat): Enter sends oldest queued follow-up on a blank composer (#1067) (https://github.com/stuarthopwood/refract/pull/1100)
- feat(1069): Model roles overhaul -- one provider switch, reasoning-level radios (https://github.com/stuarthopwood/refract/pull/1114)
- feat(700): Todo and Agents hover/focus cards, Rust taskSummary (Closes #700, Refs #701) (https://github.com/stuarthopwood/refract/pull/1118)

### Fixes

- fix(1101): Git changes panel UI polish (counter, composer inputs, busy state, untracked diff, sticky back) (https://github.com/stuarthopwood/refract/pull/1109)
- fix(1111): Git changes panel read-path hardening + polish (Closes #1111, Closes #1110) (https://github.com/stuarthopwood/refract/pull/1113)

### Other

- docs(plan): file Git changes panel feedback (#1101, #1102), amend #730 and #1060 (https://github.com/stuarthopwood/refract/pull/1103)
- App-wide softer text via opacity (#1074) (https://github.com/stuarthopwood/refract/pull/1104)
- docs(plan): #1113 gate follow-ups (#1115, #1116) (https://github.com/stuarthopwood/refract/pull/1117)
- docs: place #1119-#1122 in the plan, amend #756's row (2026-10-21) (https://github.com/stuarthopwood/refract/pull/1123)
- docs: place #1124-#1127 in the plan (2026-10-21) (https://github.com/stuarthopwood/refract/pull/1128)
- docs: place #1129-#1132 and the #471 amendment in the plan (2026-10-21) (https://github.com/stuarthopwood/refract/pull/1133)
- docs: record the 2026-10-21 backlog triage and epics #1134-#1137 in the plan (https://github.com/stuarthopwood/refract/pull/1138)
- docs: record #1085 over #1098, dotted OMP keys (#691) and fold comments in the plan (https://github.com/stuarthopwood/refract/pull/1139)
- docs: place the OMP 18.12.5 review, #1140 and #1141 in the plan (https://github.com/stuarthopwood/refract/pull/1142)
- docs: close Phase R in the plan and qualify the Approve Once trap (https://github.com/stuarthopwood/refract/pull/1143)
- docs: place #1144 and #1145 in the plan (https://github.com/stuarthopwood/refract/pull/1146)
- docs: record the app-wide whitespace rule (#1144) in components.md and the plan (https://github.com/stuarthopwood/refract/pull/1147)
- docs: correct the whitespace rule: Button sm icon side is not yet compliant (#1144) (https://github.com/stuarthopwood/refract/pull/1148)
- docs: place #1149 and record the quiet placeholder contrast departure (https://github.com/stuarthopwood/refract/pull/1150)
- docs(plan): #1069 and #700 slice (b) done, file #1151 follow-ups (https://github.com/stuarthopwood/refract/pull/1152)

## v0.7.0 (2026-10-20)

### Features

- feat(#1050): composer command pill, spellcheck off for recognised commands (https://github.com/stuarthopwood/refract/pull/1064)
- feat(#700,#701): slice (a) pinned todo panel + pin-toggle readout (https://github.com/stuarthopwood/refract/pull/1054)
- feat(464): Git changes panel, slice 1 of 3 (changes list, stage/unstage, commit, auto-refresh) (https://github.com/stuarthopwood/refract/pull/1076)
- feat(1077): collapse Stage/subagent rows to goal + See input & output toggle (https://github.com/stuarthopwood/refract/pull/1095)
- feat(#1039): Cyber Amber retuned onto Default Dark's surfaces, vivid orange accent (https://github.com/stuarthopwood/refract/pull/1094)

### Other

- docs: PLAN.md row for #1067 Enter sends queued follow-up (https://github.com/stuarthopwood/refract/pull/1068)
- docs: PLAN.md row for #1069 Model roles overhaul (https://github.com/stuarthopwood/refract/pull/1071)
- docs: PLAN row for #1070 (Settings theme picker swatch chip) (https://github.com/stuarthopwood/refract/pull/1072)
- docs: PLAN rows for #1073 (Settings dividers) and #1074 (app-wide text opacity) (https://github.com/stuarthopwood/refract/pull/1075)
- docs: PLAN row for issue #1077 (agent rows show only the goal) (https://github.com/stuarthopwood/refract/pull/1078)
- docs(gate): risk-tiered review gate design (https://github.com/stuarthopwood/refract/pull/1079)
- docs(plan): place #1080 Tab indent, #1081 slash recents, #1082 context heatmap (https://github.com/stuarthopwood/refract/pull/1083)
- docs(plan): place #1085 finished subagent cleanup (https://github.com/stuarthopwood/refract/pull/1086)
- docs(plan): #766 combined Role·Model pill, Ctrl+R cycling, change any time (https://github.com/stuarthopwood/refract/pull/1088)
- docs(plan): place #1089 Prism (https://github.com/stuarthopwood/refract/pull/1090)
- docs(plan): #691 OMP settings in Settings (read live, curated rows) (https://github.com/stuarthopwood/refract/pull/1092)
- docs(gate): review gate contracts and core implementation plan (https://github.com/stuarthopwood/refract/pull/1096)
- docs: PLAN.md row for #1098 Agent list parked status (https://github.com/stuarthopwood/refract/pull/1099)

## v0.6.0 (2026-10-20)

### Features

- feat(#741): composer role chip, pin persistence, provider-friendly details card (https://github.com/stuarthopwood/refract/pull/1037)
- feat(#1048): Holiday touches -- framework + Halloween (https://github.com/stuarthopwood/refract/pull/1053)

### Fixes

- fix(#891): Delete handles full/long-path worktrees and holder preflight (https://github.com/stuarthopwood/refract/pull/1038)
- fix(#1043): Theme submenu is a real radio list on the shared DropdownMenuRadioItem (https://github.com/stuarthopwood/refract/pull/1057)

### Other

- docs(plan): place #1039 (Cyber Amber retune, softer text) and amend the chat text colour rule (https://github.com/stuarthopwood/refract/pull/1040)
- docs(plan): place #1041 Advisor source tag (https://github.com/stuarthopwood/refract/pull/1042)
- docs(plan): place #1043 Theme submenu radios; record the menu radio rule (https://github.com/stuarthopwood/refract/pull/1044)
- docs(plan): OMP 18.10.2-18.12.2 review; retarget #520 to 18.12.2 (https://github.com/stuarthopwood/refract/pull/1045)
- docs(plan): #476 Session cleanup grilled; glossary Delete and Session cleanup (https://github.com/stuarthopwood/refract/pull/1046)
- docs(plan): #456 amended, Markdown and syntax tokens take each theme's accent (https://github.com/stuarthopwood/refract/pull/1047)
- docs(plan): place #1048 Holiday touches, add the decorative-motion exception and glossary term (https://github.com/stuarthopwood/refract/pull/1049)
- docs(plan): place #1050 composer command pill (https://github.com/stuarthopwood/refract/pull/1051)
- docs(plan): place #1055 Delete dialog follow-ups (https://github.com/stuarthopwood/refract/pull/1056)
- docs: plan update for #1048 slice 1 and #1058 follow-ups (https://github.com/stuarthopwood/refract/pull/1059)
- docs(plan): #464 slice map, slice 1 in-flight, #1060/#1061 rows (https://github.com/stuarthopwood/refract/pull/1062)
- chore: move holiday IPC types out of ipc.ts to clear the file-size cap (https://github.com/stuarthopwood/refract/pull/1063)
- docs(plan): #1043 done, #1065 follow-ups placed (https://github.com/stuarthopwood/refract/pull/1066)

## v0.5.0 (2026-10-19)

### Features

- feat(chat): #1012 history dialog follow-ups (focus tooltip, focus ring, date truncate, verify-439) (https://github.com/stuarthopwood/refract/pull/1024)
- feat(#975): code-block background follows each theme's own --card, not the bundled Shiki theme (https://github.com/stuarthopwood/refract/pull/1032)

### Fixes

- fix(991): Stage row focus, toggle memory, selector scoping (https://github.com/stuarthopwood/refract/pull/999)
- fix(subagents): scope async-result job matching to unresolved Stage items (#989) [live-verified] (https://github.com/stuarthopwood/refract/pull/1003)
- fix(862): stream bounded Conversation preview scan past OMP's new prelude entries (https://github.com/stuarthopwood/refract/pull/1006)
- fix(439): Conversation history truncates with an ellipsis, no horizontal scroll (https://github.com/stuarthopwood/refract/pull/1011)
- fix(1000): Stage rows defer running auto-open to the chain row once a turn has two or more Stages (https://github.com/stuarthopwood/refract/pull/1007)
- fix(911): Stop-cut-short tool rows settle to a neutral cancelled status (https://github.com/stuarthopwood/refract/pull/1015)
- fix(a11y): preserve focus when a solo Stage gains a second agent (https://github.com/stuarthopwood/refract/pull/1027)
- fix(chat): notice severity tokens, non-dismissing unknown-command warning toast (https://github.com/stuarthopwood/refract/pull/1031)

### Other

- Slash refusal text, notice wrap, advisor settings mention (#938 items 2, 3, 5) (https://github.com/stuarthopwood/refract/pull/996)
- docs(plan): add #1004 follow-ups from #991/#938 gates (https://github.com/stuarthopwood/refract/pull/1005)
- docs(plan): add #1008 follow-up from #1007/#1000 ui gate (https://github.com/stuarthopwood/refract/pull/1009)
- docs(plan): confirm #439 history-dialog truncation fix, record decision (https://github.com/stuarthopwood/refract/pull/1010)
- docs: place #1012 follow-ups row in PLAN.md (https://github.com/stuarthopwood/refract/pull/1013)
- docs: PLAN.md row for #1016 (#802 scrollbar follow-ups) (https://github.com/stuarthopwood/refract/pull/1017)
- docs: PLAN.md row for #1018 (#911 gate follow-ups, PR #1015) (https://github.com/stuarthopwood/refract/pull/1019)
- docs(plan): add #1021 and #1022 rows (https://github.com/stuarthopwood/refract/pull/1023)
- UI polish: Stage rows - failed Stage label colour and jump to Stage from the chain row (#1008) (https://github.com/stuarthopwood/refract/pull/1020)
- docs(plan): add #1025 row, mark #1008 done (https://github.com/stuarthopwood/refract/pull/1026)
- chore(scripts): #1022 verify-563 targets selectable tree rows (https://github.com/stuarthopwood/refract/pull/1028)
- docs(plan): add #1029 row (#1001 gate follow-ups) (https://github.com/stuarthopwood/refract/pull/1030)

## v0.4.0 (2026-10-18)

### Features

- feat(chat): #917 allow /advisor (on, off, status) per Session (https://github.com/stuarthopwood/refract/pull/923)
- feat(r559): session list search field (#559) (https://github.com/stuarthopwood/refract/pull/939)
- feat(r560): quiet alert rows -- low memory opens a triage list, unverified omp version opens Health check (https://github.com/stuarthopwood/refract/pull/945)
- feat(554): Settings chat reading width (Full default, Reading column 64rem) (https://github.com/stuarthopwood/refract/pull/966)
- Feat: fuzzy slash-command search, subcommand step, command-reply turn time (#947, #938) (https://github.com/stuarthopwood/refract/pull/954)
- feat(925,924): diff-stat colour and reasoning gauge needle (https://github.com/stuarthopwood/refract/pull/967)
- Feat(#551): Nordic Frost and Cyber Amber dark presets; #552 HC decision + partial fix (red at 7:1) (https://github.com/stuarthopwood/refract/pull/973)
- feat(937): advisor chip in the composer status line (https://github.com/stuarthopwood/refract/pull/972)
- Feat: attach any file type, inlining text up to 256 KB (#926) (https://github.com/stuarthopwood/refract/pull/976)
- feat(941): Stage naming, green finished state, real dependencies (part 1 of 2) (https://github.com/stuarthopwood/refract/pull/979)
- feat(chat): centre and enlarge the Session start notice for every Session (https://github.com/stuarthopwood/refract/pull/978)
- feat(941): Subagent panel Stage grouping, green state, Up next (part 2 of 2) (https://github.com/stuarthopwood/refract/pull/993)

### Fixes

- fix(#556): zero-box sweep for NoticeRow and ChatPane detail disclosures (https://github.com/stuarthopwood/refract/pull/944)
- fix(renderer): annotate cn's type so typecheck passes on main (https://github.com/stuarthopwood/refract/pull/961)
- fix(chat): collapsed tool group Error line prefix runs into the message (https://github.com/stuarthopwood/refract/pull/963)
- fix(chat): toasts no longer cover the Send button (#980) (https://github.com/stuarthopwood/refract/pull/982)
- fix(shell): set the window icon and AppUserModelID so the taskbar shows the Refract logo (#880) (https://github.com/stuarthopwood/refract/pull/987)
- fix(session): include startProgress in sessions.list() summary rows (https://github.com/stuarthopwood/refract/pull/988)

### Other

- docs(plan): v0.3.0 feedback #924-#928, Composer tone rule replaced (#927) (https://github.com/stuarthopwood/refract/pull/929)
- docs(plan): Pull requests list feedback, #499 amended and #930 filed (https://github.com/stuarthopwood/refract/pull/931)
- docs(plan): place #932 Ask card notes (https://github.com/stuarthopwood/refract/pull/933)
- docs: reusable UI components rule, ADR 0003; place #934 and #935 (https://github.com/stuarthopwood/refract/pull/936)
- Profile menu update entry + sidebar Pull requests active count (#569) (https://github.com/stuarthopwood/refract/pull/920)
- docs: place #941 Stage polish; glossary and status-colour amendment (https://github.com/stuarthopwood/refract/pull/942)
- Chat: show the time above the user message, mark turn boundaries clearly (#555) (https://github.com/stuarthopwood/refract/pull/940)
- docs(plan): place late 2026-10-16 issues (#937, #938, #943, #946, #947) (https://github.com/stuarthopwood/refract/pull/948)
- Chore: require shared CARGO_TARGET_DIR in live-check scripts and ci-local (https://github.com/stuarthopwood/refract/pull/949)
- docs(plan): place #952 zero-box gate follow-ups (https://github.com/stuarthopwood/refract/pull/955)
- docs(plan): place #956 alert rows follow-ups (https://github.com/stuarthopwood/refract/pull/957)
- Quiet composer (#927) and status line type (#928) (https://github.com/stuarthopwood/refract/pull/951)
- docs(plan): place #959 quiet composer follow-ups (https://github.com/stuarthopwood/refract/pull/960)
- Chat: borderless thread for grouped tool calls and command-style rows (#632) (https://github.com/stuarthopwood/refract/pull/950)
- docs(plan): add #964 error-prefix follow-ups row (https://github.com/stuarthopwood/refract/pull/965)
- Pull requests: filter redesign (#499) and resizable list column (#930) (https://github.com/stuarthopwood/refract/pull/953)
- docs: file #980 toast-covers-Send bug in PLAN.md (https://github.com/stuarthopwood/refract/pull/981)
- docs(plan): place #983 toast and quick-create follow-ups (https://github.com/stuarthopwood/refract/pull/984)
- docs(plan): place #985 start prompt investigation (https://github.com/stuarthopwood/refract/pull/986)
- docs(plan): place #989 async-result Stage row (https://github.com/stuarthopwood/refract/pull/990)
- docs(plan): place #991 Stage row focus and toggle follow-ups (https://github.com/stuarthopwood/refract/pull/992)
- docs(plan): file #994 verify-672 script follow-ups (https://github.com/stuarthopwood/refract/pull/995)
- docs: add #997 notices/refusal toasts follow-ups to PLAN.md (https://github.com/stuarthopwood/refract/pull/998)

## v0.3.0 (2026-10-16)

### Features

- feat(chat): composer restyle with status line and in-box pickers (#564) (https://github.com/stuarthopwood/refract/pull/877)
- feat(chat): #572 Ask card restyle - tab row, tick boxes, structured dialog (https://github.com/stuarthopwood/refract/pull/900)
- feat(sessions): Unread response status icon, new idle icon (#731) (https://github.com/stuarthopwood/refract/pull/902)
- feat(chat,subagents): subagent stages, chain row and tree panel (#563) (https://github.com/stuarthopwood/refract/pull/899)
- feat(chat): connected-log spine (guide rails) -- CollapsedLine geometry, ToolGroupRow on SpineList (https://github.com/stuarthopwood/refract/pull/906)
- feat(chat): #570 tool row colour treatment -- neutral success, error icon/label/line, group meta counts (https://github.com/stuarthopwood/refract/pull/909)
- feat(chat): #557 collapse consecutive thoughts into one Thought process row (https://github.com/stuarthopwood/refract/pull/912)
- feat(chat): #558 blocker callout -- accent bar, locations, Copy, Ask agent to address this (https://github.com/stuarthopwood/refract/pull/916)

### Other

- docs(plan): place installer and updater feedback issues (https://github.com/stuarthopwood/refract/pull/884)
- docs(plan): place the temp-folder leak issue (https://github.com/stuarthopwood/refract/pull/886)
- docs(plan): place #887 Project colour; amend decorative-colour rule (https://github.com/stuarthopwood/refract/pull/888)
- docs(design): allow a user-chosen Project colour in the colour rule (#887) (https://github.com/stuarthopwood/refract/pull/889)
- docs(plan): place #891 Delete Session dead-end bug (A9) (https://github.com/stuarthopwood/refract/pull/892)
- docs(plan): #891 git metadata contract (no repo-wide prune) (https://github.com/stuarthopwood/refract/pull/893)
- docs(plan): place #877 review follow-ups (https://github.com/stuarthopwood/refract/pull/898)
- refactor(sessions): split SessionList.tsx along its group/row seams (#811) (https://github.com/stuarthopwood/refract/pull/901)
- UI polish: Session list collapse/expand toolbar + persisted state (#735) (https://github.com/stuarthopwood/refract/pull/905)
- Session list restyle: rows, group headers and footer, to the mock (#567) (https://github.com/stuarthopwood/refract/pull/910)
- Pull requests: restyle list rows, header, tabs and the detail layout to the mock (#568) (https://github.com/stuarthopwood/refract/pull/914)
- docs: remove scratch copies of PLAN.md (https://github.com/stuarthopwood/refract/pull/922)

## v0.2.0 (2026-10-15)

### Features

- feat: brand watermark (spec 012) (https://github.com/stuarthopwood/refract/pull/462)
- feat: brand spinner (spec 011) (https://github.com/stuarthopwood/refract/pull/461)
- feat: profile and accounts (spec 008) (https://github.com/stuarthopwood/refract/pull/451)
- feat(session-list): add repository after first-run (#447) (https://github.com/stuarthopwood/refract/pull/486)
- feat(session-list): remove a repository, blocked while it owns Sessions (#488) (https://github.com/stuarthopwood/refract/pull/493)
- feat(#480): persisted repository display-name rename (https://github.com/stuarthopwood/refract/pull/586)
- feat(#509): Resume button on Sessions terminated unexpectedly (https://github.com/stuarthopwood/refract/pull/585)
- feat(chat): Copy button on every code surface (#524) (https://github.com/stuarthopwood/refract/pull/597)
- Feat: animated agent-working spinner replaces the brand spinner (#612) (https://github.com/stuarthopwood/refract/pull/616)
- feat(#457): wire thinking/tool-call Settings toggles into the chat transcript (https://github.com/stuarthopwood/refract/pull/595)
- feat(#610): hyperlinks for web URLs and worktree file paths in chat (https://github.com/stuarthopwood/refract/pull/642)
- feat(#6): Ctrl+N creates a new Session (first slice) (https://github.com/stuarthopwood/refract/pull/647)
- feat(tauri): land the Rust (Tauri v2) build on main, milestone 1 (#780, part of R1 #784) (https://github.com/stuarthopwood/refract/pull/805)
- feat(r5): readout, subagents and memory warning in Rust (https://github.com/stuarthopwood/refract/pull/845)
- feat(tauri): name the app Refract and use the logo as the installer icon (https://github.com/stuarthopwood/refract/pull/855)
- feat(release): one-command pnpm release with version bump, changelog and local CI (https://github.com/stuarthopwood/refract/pull/853)

### Fixes

- fix(chat): ask question card renders sanitised markdown, vertical wrapping options (#491, #497) (https://github.com/stuarthopwood/refract/pull/534)
- fix(reattach): a lower message count re-baselines; start-failed banner gets recovery actions (#449) (https://github.com/stuarthopwood/refract/pull/535)
- fix(subagents): wrap long content and fix padding in the Agents panel (#492) (https://github.com/stuarthopwood/refract/pull/542)
- fix(chat): switching Sessions lands at the end and restores a detached position (#485) (https://github.com/stuarthopwood/refract/pull/574)
- fix(subagents): restore the Subagents pill after a crash and resume, durable turn marker (#489, #536) (https://github.com/stuarthopwood/refract/pull/575)
- fix(chat): reset Context/Todo/Subagents chips after New conversation (#577) (https://github.com/stuarthopwood/refract/pull/592)
- fix(chat): atomic queued-message send-now and remove (#540) (https://github.com/stuarthopwood/refract/pull/591)
- fix(main): taskbar/notification icon shows Refract logo, not Electron atom (#494) (https://github.com/stuarthopwood/refract/pull/590)
- fix(indent): restore 2-space indentation in 4 files damaged by the write-tool bug (#387) (https://github.com/stuarthopwood/refract/pull/589)
- fix(#510): detect unexpected termination from the Conversation tail (slices 1-3) (https://github.com/stuarthopwood/refract/pull/584)
- fix(chat): replace optimistic reservations in queued chips (#540 follow-up) (https://github.com/stuarthopwood/refract/pull/598)
- fix(omp): replace fixed 60s ready-frame kill with staged wait + log tail (#512) (https://github.com/stuarthopwood/refract/pull/581)
- fix(pr-view): repository selector drag-region dead-click and merge dialog overflow (#500, #498) (https://github.com/stuarthopwood/refract/pull/583)
- fix(main): use a distinct AppUserModelId for dev launches (#494) (https://github.com/stuarthopwood/refract/pull/615)
- fix(#603): Resume (#509) follow-ups from the final #585 review (https://github.com/stuarthopwood/refract/pull/626)
- fix(#599): Delete Session fails with "is not a working tree" and cannot be retried (https://github.com/stuarthopwood/refract/pull/627)
- fix: flush install writes, cap release-view error, stream omp script body (follow-up #794) (https://github.com/stuarthopwood/refract/pull/832)
- fix(r13a): never import real Electron data into an overridden data dir (https://github.com/stuarthopwood/refract/pull/854)
- fix(r3): wire TranscriptState::set_terminated_unexpectedly from crash-tail detection (https://github.com/stuarthopwood/refract/pull/851)
- fix(rm): unify /role and /switch @<role> validation, fix colon-id and sweep-retry edge cases (https://github.com/stuarthopwood/refract/pull/852)
- fix(rm): sweep re-read race, alias-hop resolution, logging scope (https://github.com/stuarthopwood/refract/pull/857)
- fix(r5): reattach notice dead-code gap + stream-eviction dedupe churn (https://github.com/stuarthopwood/refract/pull/858)
- fix(tauri): stop blocking frame delivery on the settle-time get_state (#856) (https://github.com/stuarthopwood/refract/pull/859)
- fix(rust): let scratch debug instances run beside a live Refract (https://github.com/stuarthopwood/refract/pull/864)

### Other

- spec 007: app themes (presets, live preview, Mermaid/syntax theming) (https://github.com/stuarthopwood/refract/pull/390)
- Brand: new app icon and SVG hero (https://github.com/stuarthopwood/refract/pull/396)
- Spec 011: Brand spinner (https://github.com/stuarthopwood/refract/pull/407)
- Spec 012: Brand watermark (https://github.com/stuarthopwood/refract/pull/426)
- spec 003: pull request management (browse, review, merge, start a session from a PR) (https://github.com/stuarthopwood/refract/pull/389)
- docs: add PLAN.md work queue and agent pointers (https://github.com/stuarthopwood/refract/pull/481)
- docs(plan): confirm the story and approach with Stuart before starting (https://github.com/stuarthopwood/refract/pull/484)
- docs(spec-001): spec and plan for removing a repository (https://github.com/stuarthopwood/refract/pull/487)
- docs: plan update - FDB panels (p1), session status style, probes (https://github.com/stuarthopwood/refract/pull/483)
- Bump actions/setup-node from 4.4.0 to 7.0.0 (https://github.com/stuarthopwood/refract/pull/95)
- Bump actions/checkout from 4.4.0 to 7.0.1 (https://github.com/stuarthopwood/refract/pull/96)
- docs: plan update - #494 icon bug, A1 and A5 done (https://github.com/stuarthopwood/refract/pull/495)
- docs: plan update - #497 to #500 (https://github.com/stuarthopwood/refract/pull/501)
- docs: plan update - #502 to #507 (https://github.com/stuarthopwood/refract/pull/508)
- docs: plan update - #510 P1 at the top (A0) (https://github.com/stuarthopwood/refract/pull/511)
- docs: plan update - #515 to #529 (https://github.com/stuarthopwood/refract/pull/530)
- docs: plan update - #536 Subagents pill (https://github.com/stuarthopwood/refract/pull/537)
- docs: plan update - #538 right pane rules (https://github.com/stuarthopwood/refract/pull/539)
- docs: plan update - #540 queued messages (https://github.com/stuarthopwood/refract/pull/541)
- docs: plan update - #543 skill rows (https://github.com/stuarthopwood/refract/pull/544)
- docs: plan update - #545 log rendering audit (https://github.com/stuarthopwood/refract/pull/546)
- docs: plan update - #547 skill-prompt, #545 provenance (https://github.com/stuarthopwood/refract/pull/548)
- docs: plan update - UI refresh epic #549 (#550 to #561) (https://github.com/stuarthopwood/refract/pull/562)
- docs: plan update - mockup review gaps #563 to #572 (https://github.com/stuarthopwood/refract/pull/573)
- docs: plan update - #563, #564, #572 raised to p1 (https://github.com/stuarthopwood/refract/pull/576)
- docs: plan update - #577 chips reset on New conversation (https://github.com/stuarthopwood/refract/pull/578)
- docs(plan): settle Phase A merged-PR rows, dedupe A2b/A2c, verify spec 003/008/011/012 task issues (https://github.com/stuarthopwood/refract/pull/587)
- docs(plan): add A7 (#599) Delete Session worktree dead end (https://github.com/stuarthopwood/refract/pull/600)
- docs(plan): #601 setup screen polish, tighten A7 orphan predicate (https://github.com/stuarthopwood/refract/pull/602)
- docs(plan): place #603 Resume follow-ups as row A2i (https://github.com/stuarthopwood/refract/pull/604)
- #550 Theme foundation: palette v2, surface ladder, divider vs control-edge classes (https://github.com/stuarthopwood/refract/pull/596)
- Add repo rule: no new tests while rapid prototyping (https://github.com/stuarthopwood/refract/pull/605)
- Settings: Model roles section backed by omp config (#455) (https://github.com/stuarthopwood/refract/pull/594)
- Soften panel dividers; remove header bottom borders (https://github.com/stuarthopwood/refract/pull/606)
- docs(spike): partial probe results on omp 18.8.0 (#520, B2) (https://github.com/stuarthopwood/refract/pull/582)
- docs(design): UI design system from the #474 grill (https://github.com/stuarthopwood/refract/pull/580)
- docs(spec): right pane shell (#538, #393, #394) — spec, plan, tasks (https://github.com/stuarthopwood/refract/pull/588)
- docs(design): header shades replace divider lines; docs-PR merge rule (https://github.com/stuarthopwood/refract/pull/607)
- docs(plan): reconcile statuses after the 2026-10-08/09 merge run (https://github.com/stuarthopwood/refract/pull/608)
- docs: focus ring stays achromatic (decided); drop stale plan SHA (https://github.com/stuarthopwood/refract/pull/609)
- docs: place #610 (chat hyperlinks) in the plan (https://github.com/stuarthopwood/refract/pull/611)
- docs: place #612 (agent-working spinner, supersedes spec 011) in the plan (https://github.com/stuarthopwood/refract/pull/613)
- docs(plan): record live verification of #510/#509, re-open A6 taskbar icon (https://github.com/stuarthopwood/refract/pull/614)
- docs(plan): #618 session start polish (https://github.com/stuarthopwood/refract/pull/619)
- docs: place #620 and #621 in the plan (https://github.com/stuarthopwood/refract/pull/622)
- docs(plan): A6 (#494 taskbar icon) in-flight -> done, live-verified (https://github.com/stuarthopwood/refract/pull/617)
- docs(plan): #623 window state lane (https://github.com/stuarthopwood/refract/pull/624)
- docs(plan): record app updates request (spec 006 US3) (https://github.com/stuarthopwood/refract/pull/625)
- docs(plan): #628 tool call rows, correct app updates wording (https://github.com/stuarthopwood/refract/pull/629)
- docs(plan): #630 edit call rows (https://github.com/stuarthopwood/refract/pull/631)
- docs(plan): #632 grouped and command-style call rows (https://github.com/stuarthopwood/refract/pull/633)
- Close a Session's chat pane (#621) (https://github.com/stuarthopwood/refract/pull/634)
- Follow-up: Ctrl+W/modal-guard polish from #634 gate (#621) (https://github.com/stuarthopwood/refract/pull/636)
- docs(plan): #638 repository order (https://github.com/stuarthopwood/refract/pull/639)
- Ctrl+, opens Settings; trim keyboard table to reality (#395, #429) (https://github.com/stuarthopwood/refract/pull/637)
- Add "New session from {branch}" to the Session row's item menu (#620) (https://github.com/stuarthopwood/refract/pull/635)
- Fix comment accuracy: Turkish-Q W/comma key claims (gate follow-up) (https://github.com/stuarthopwood/refract/pull/640)
- Remove the Setup/readiness screen's grey box (#601) (https://github.com/stuarthopwood/refract/pull/641)
- UI polish: one cross-repository Archived group styled like a repository header (#527) (https://github.com/stuarthopwood/refract/pull/643)
- Composer: empty-state hint overlay for Markdown and slash commands (#533) (https://github.com/stuarthopwood/refract/pull/644)
- UI polish: icons on session list group headers (#528) (https://github.com/stuarthopwood/refract/pull/645)
- Session start: unboxed starting message, random pool, real history signal (#618) (https://github.com/stuarthopwood/refract/pull/649)
- Docs: icon rule (Tabler when lucide lacks the icon) and closed shortcut issues (https://github.com/stuarthopwood/refract/pull/651)
- Docs: plan refresh 2026-10-10 (https://github.com/stuarthopwood/refract/pull/652)
- docs(plan): #638 reorder returns the canonical list (https://github.com/stuarthopwood/refract/pull/653)
- Chat: tool-call dialogs (#628) + capped edit diff (#630) (https://github.com/stuarthopwood/refract/pull/654)
- docs(plan): worktree hygiene lanes (#658, #657, #656) (https://github.com/stuarthopwood/refract/pull/659)
- Right pane shell: foundation + Subagents panel hosted (spec 013 slice 1 of 4) (https://github.com/stuarthopwood/refract/pull/655)
- docs(plan): portable workflow and Session notes (#658 amended, #660) (https://github.com/stuarthopwood/refract/pull/661)
- docs(plan): #660 is p1, scope limited to Refract facts (https://github.com/stuarthopwood/refract/pull/662)
- Right pane shell: FDB Knowledge/Agent Builder placeholders, tab-bar restructure (spec 013 slice 2 of 4) (https://github.com/stuarthopwood/refract/pull/663)
- Right pane shell: Settings switch + sample content (spec 013 slice 3 of 4, PR3 of 4) (https://github.com/stuarthopwood/refract/pull/664)
- Right pane shell: non-drag width-preset control + final live verification (spec 013 slice 4, PR4 of 4) (https://github.com/stuarthopwood/refract/pull/665)
- docs/PLAN.md: C1 row reflects PR1-PR4 merged (#538 right pane shell) (https://github.com/stuarthopwood/refract/pull/666)
- Side chat (/btw): spec 014 + constitution amendment (docs only) (https://github.com/stuarthopwood/refract/pull/667)
- Slice 1+2: side chat hosted + native btw RPC wiring (https://github.com/stuarthopwood/refract/pull/668)
- Side chat (/btw): Slice 3 polish -- Copy action, Clear thread, full gate + live verification (https://github.com/stuarthopwood/refract/pull/669)
- Spec 015: file explorer (issue #463) -- Spec Kit docs only (https://github.com/stuarthopwood/refract/pull/670)
- docs(plan): #672 session start message centred and larger (p1) (https://github.com/stuarthopwood/refract/pull/673)
- docs(plan): #674 right pane resize and surface, #675 side chat composer (https://github.com/stuarthopwood/refract/pull/676)
- docs(plan): #674 width control required, #675 Send and Clear thread (https://github.com/stuarthopwood/refract/pull/677)
- docs(plan): #678 switching animations (https://github.com/stuarthopwood/refract/pull/679)
- docs(plan): #680 close chat pane icon (https://github.com/stuarthopwood/refract/pull/681)
- docs(plan): #682 title bar surface (https://github.com/stuarthopwood/refract/pull/683)
- docs(plan): #684 split focus cue, #682 top-layer bar (https://github.com/stuarthopwood/refract/pull/685)
- docs(plan): #686 ghost button, #687 current work banner (https://github.com/stuarthopwood/refract/pull/688)
- docs(plan): #689 OMP release review process (https://github.com/stuarthopwood/refract/pull/690)
- docs(plan): OMP feature batch (#691 to #698) (https://github.com/stuarthopwood/refract/pull/699)
- docs(plan): #700, #701, #702, fix #687 row (https://github.com/stuarthopwood/refract/pull/703)
- docs(plan): agent reactions found (#704) (https://github.com/stuarthopwood/refract/pull/705)
- docs(plan): #706 XState spike result (https://github.com/stuarthopwood/refract/pull/707)
- docs(plan): correct @xstate/store speed figure (#706) (https://github.com/stuarthopwood/refract/pull/708)
- docs(plan): add #709 SessionAgent split (https://github.com/stuarthopwood/refract/pull/710)
- docs(plan): scope the #709 size claim (https://github.com/stuarthopwood/refract/pull/711)
- docs(plan): add #712 and the Agents panel refinements (https://github.com/stuarthopwood/refract/pull/713)
- docs(plan): add #714 Settings polish (https://github.com/stuarthopwood/refract/pull/715)
- docs(plan): probe-gate the #714 inherited-model display (https://github.com/stuarthopwood/refract/pull/716)
- docs(plan): add #717 Settings icons (https://github.com/stuarthopwood/refract/pull/718)
- docs(plan): add #719 tool call markdown (https://github.com/stuarthopwood/refract/pull/720)
- docs(plan): #628 row, #719 is proposed not shipped (https://github.com/stuarthopwood/refract/pull/721)
- File explorer (spec 015, #463) -- Slices 1-3, gate rounds 4-19 (two keyboard-focus defects open, disclosed) (https://github.com/stuarthopwood/refract/pull/671)
- Spec 009 amendment: path-based image attach (#514) + drag-and-drop (#432) -- docs only (https://github.com/stuarthopwood/refract/pull/722)
- docs(plan): add #724 current branch in the composer strip (https://github.com/stuarthopwood/refract/pull/725)
- docs(plan): #724 resolve HEAD path with git rev-parse (https://github.com/stuarthopwood/refract/pull/726)
- docs(plan): add #729, #730, #731, #732 (https://github.com/stuarthopwood/refract/pull/733)
- docs(plan): #730 no dead Git changes rail button (https://github.com/stuarthopwood/refract/pull/734)
- docs(plan): add #735 Session list collapse (https://github.com/stuarthopwood/refract/pull/736)
- docs(plan): #735 aria-disabled no-op buttons (https://github.com/stuarthopwood/refract/pull/737)
- docs(plan): add #738 pane resize handles (https://github.com/stuarthopwood/refract/pull/739)
- docs(plan): add P0 model and role row (#454, #740, #741) (https://github.com/stuarthopwood/refract/pull/742)
- docs(plan): #740 start-time roles are probe-gated (https://github.com/stuarthopwood/refract/pull/743)
- docs(plan): add #744 attachment-only send (https://github.com/stuarthopwood/refract/pull/745)
- docs(plan): add #746 pane error banner redesign (https://github.com/stuarthopwood/refract/pull/747)
- docs(plan): add #748 hide Sessions (https://github.com/stuarthopwood/refract/pull/749)
- docs(plan): add the chat navigation lane (#750 to #754) (https://github.com/stuarthopwood/refract/pull/755)
- docs(plan): add #756 Explorer row actions (https://github.com/stuarthopwood/refract/pull/757)
- docs(plan): add #758 virtual target links bug (https://github.com/stuarthopwood/refract/pull/759)
- docs(plan): add #760 custom commands and skills (https://github.com/stuarthopwood/refract/pull/761)
- docs(plan): add #762 /switch command (https://github.com/stuarthopwood/refract/pull/763)
- docs(plan): #762 /model is an alias of /switch (https://github.com/stuarthopwood/refract/pull/764)
- docs(plan): #762 /models opens the Model roles settings (https://github.com/stuarthopwood/refract/pull/765)
- docs(plan): add #766 role switcher (https://github.com/stuarthopwood/refract/pull/767)
- docs(plan): add #768 and #769 (https://github.com/stuarthopwood/refract/pull/770)
- docs(plan): add B8 OMP worker memory probes (#772, #773) (https://github.com/stuarthopwood/refract/pull/774)
- Composer: path-based image attach (#514) + drag-and-drop (#432) (https://github.com/stuarthopwood/refract/pull/723)
- docs(plan): add streaming performance lane (#776-#779) and Rust build experiment (#780) (https://github.com/stuarthopwood/refract/pull/781)
- docs: PLAN status after C4 and composer images merges (https://github.com/stuarthopwood/refract/pull/775)
- chat: skill rows (#543 first slice) + skill-prompt row (#547) (https://github.com/stuarthopwood/refract/pull/782)
- docs(plan): Rust promotion plan of attack (epic #797) (https://github.com/stuarthopwood/refract/pull/798)
- docs(plan): rust-tauri uncommitted edits are not an R1 task (https://github.com/stuarthopwood/refract/pull/799)
- docs(plan): add #800 icon rail size (https://github.com/stuarthopwood/refract/pull/801)
- docs(plan): add #802 double scrollbar bug (https://github.com/stuarthopwood/refract/pull/803)
- docs(plan): #802 candidate framing (https://github.com/stuarthopwood/refract/pull/804)
- docs(plan): god-file ratchet and splits (#806 to #814) (https://github.com/stuarthopwood/refract/pull/815)
- RM0: OMP model/role family probes over rpc-ui (https://github.com/stuarthopwood/refract/pull/817)
- R10a: shell spikes (window drag, file drop, clipboard paste, notification click, WebView2 audit) (https://github.com/stuarthopwood/refract/pull/818)
- R11a: installer and update probes (#794) (https://github.com/stuarthopwood/refract/pull/819)
- R1: Tauri is the default build, Windows CI, check:parity and per-lane Rust modules (#784) (https://github.com/stuarthopwood/refract/pull/816)
- R12a: CDP harness + recorded-frame fake omp for the Tauri build (https://github.com/stuarthopwood/refract/pull/820)
- R4: chat send path, attachments, image caps and slash-command source policy (https://github.com/stuarthopwood/refract/pull/821)
- R10b: window shell, notifications, single instance, window state, security baseline (#793) (https://github.com/stuarthopwood/refract/pull/823)
- R2: session worktree and lifecycle parity (archive, restore, delete, recreate, diffStat, reveal, remotes, rename) (https://github.com/stuarthopwood/refract/pull/826)
- R8: Settings setters, theme, model roles, generic omp config, native menu (https://github.com/stuarthopwood/refract/pull/822)
- R9: GitHub parity -- pull requests, accounts, OMP sign-in, release notes (#792) (https://github.com/stuarthopwood/refract/pull/824)
- R7: File Explorer and file-security parity (https://github.com/stuarthopwood/refract/pull/828)
- docs: update Phase R status rows (https://github.com/stuarthopwood/refract/pull/830)
- docs: R13 trigger decision and R13a split (#796) (https://github.com/stuarthopwood/refract/pull/831)
- R11b: installer, dependency install and updates on Tauri (#794) (https://github.com/stuarthopwood/refract/pull/829)
- docs(plan): add #838 and #839 (https://github.com/stuarthopwood/refract/pull/840)
- docs(plan): #838 A2A steering in the same style (https://github.com/stuarthopwood/refract/pull/841)
- R13a: one-time Electron-to-Rust data import (#796 acceptance item 6) (https://github.com/stuarthopwood/refract/pull/833)
- updates: sign the installer locally and pin the signer cert (refs #794) (https://github.com/stuarthopwood/refract/pull/837)
- R3: agent start, recovery and resume as a typed state machine (https://github.com/stuarthopwood/refract/pull/827)
- R12b: transcript golden tests, contract replay, schema drift check, performance proof (https://github.com/stuarthopwood/refract/pull/834)
- docs(plan): add #842 and #843, settle #839 (https://github.com/stuarthopwood/refract/pull/844)
- RM: the P0 model and role family in Rust (set_model, cycle_model, roles, switch/role commands, plan gap) (https://github.com/stuarthopwood/refract/pull/836)
- docs(plan): add #846 idle agent stop (https://github.com/stuarthopwood/refract/pull/847)
- docs(plan): add #848 side chat handoff (https://github.com/stuarthopwood/refract/pull/849)
- docs(plan): refresh Phase R statuses from merged PRs (2026-10-14) (https://github.com/stuarthopwood/refract/pull/850)
- Rust R6: side chat (/btw) and word prediction, with the off switch (#772) (https://github.com/stuarthopwood/refract/pull/860)
- docs: update PLAN.md for PRs merged 2026-10-14 (https://github.com/stuarthopwood/refract/pull/861)
- docs: add #862 conversation list bug to PLAN.md (https://github.com/stuarthopwood/refract/pull/863)
- docs: record mockup stories review in PLAN.md (https://github.com/stuarthopwood/refract/pull/866)
- docs(plan): place #867 Add project flyout and clone (https://github.com/stuarthopwood/refract/pull/868)
- docs(plan): place #869 Home pane (https://github.com/stuarthopwood/refract/pull/870)
- chore(process): start every story with /grill-with-docs, then the full Spec Kit plan (https://github.com/stuarthopwood/refract/pull/871)
- docs: grill #867 and #869; CONTEXT.md Project, GitHub repository, Home (https://github.com/stuarthopwood/refract/pull/872)
- docs: grill #504 Issues view; place #874 (https://github.com/stuarthopwood/refract/pull/875)
- chore: delete the Electron build (R13, #796) (https://github.com/stuarthopwood/refract/pull/873)
- docs(plan): place #878 Markdown editor; glossary Rendered and Source view (https://github.com/stuarthopwood/refract/pull/879)
