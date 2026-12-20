;;; infocast.el --- Emacs-native, voice-narrated, multi-modal learning studio -*- lexical-binding: t; -*-

;; Copyright (C) 2026
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1"))
;; Keywords: education, multimedia, org, tools

;;; Commentary:
;; Entry point for InfoCast (`infocast'):
;; - Registers capability-scoped `infocast.*' RPC handlers on `effect-ui-commands'
;;   (never arbitrary `eval')
;; - Provides `infocast-global-mode' with repeatable `C-c I' ambient transport
;;   controls (speed, scrubbing, rewind sentence, A-B loop, bookmark, Org link,
;;   Ask Tutor) working from ANY Emacs buffer or workspace
;; - Provides `infocast-mode-line-mode' for a live ambient playback HUD in
;;   `global-mode-string'

;;; Code:

(require 'cl-lib)
(require 'json)
(require 'subr-x)
(require 'effect-ui)
(require 'effect-ui-commands)
(require 'effect-ui-protocol)
(require 'infocast-stage)
(require 'infocast-exercise)
(require 'infocast-org)
(require 'infocast-tutor)

(defgroup infocast nil
  "Emacs-native voice-narrated multi-modal interactive learning studio."
  :group 'tools
  :prefix "infocast-")

(defcustom infocast-package-root
  (let* ((this-file (or load-file-name buffer-file-name))
         (elisp-dir (and this-file (file-name-directory this-file))))
    (and elisp-dir (expand-file-name ".." elisp-dir)))
  "Root directory of `infocast' containing `src/Daemon.ts'."
  :type '(choice (const :tag "Auto-detect" nil) directory)
  :group 'infocast)

(defcustom infocast-node-command '("node")
  "Node.js command prefix used to run the `infocast' runtime."
  :type '(repeat string)
  :group 'infocast)

(defcustom infocast-state-dir nil
  "Optional override for InfoCast state dir (`$XDG_STATE_HOME/infocast')."
  :type '(choice (const :tag "Default XDG state dir" nil) directory)
  :group 'infocast)

(defcustom infocast-global-prefix "C-c I"
  "Global key prefix for ambient InfoCast controls (`infocast-global-mode')."
  :type 'string
  :group 'infocast)

(defvar infocast--connection nil
  "Active `effect-ui-connection' for InfoCast, if running.")

(defvar infocast--mode-line-string ""
  "Live ambient HUD string displayed in `global-mode-string'.")
(put 'infocast--mode-line-string 'risky-local-variable t)

(defun infocast--resolved-state-dir ()
  "Return resolved InfoCast durable state directory."
  (or infocast-state-dir
      (getenv "INFOCAST_STATE_DIR")
      (expand-file-name
       "infocast"
       (or (getenv "XDG_STATE_HOME")
           (expand-file-name "~/.local/state")))))

(defun infocast--control-socket-path ()
  "Return path to InfoCast's global ambient control Unix socket."
  (expand-file-name "control.sock" (infocast--resolved-state-dir)))

(defun infocast--format-clock (ms)
  "Format milliseconds MS as MM:SS."
  (let* ((sec (max 0 (/ (or ms 0) 1000)))
         (m (/ sec 60))
         (s (% sec 60)))
    (format "%02d:%02d" m s)))

(defun infocast-format-ambient-hud (payload)
  "Format ambient mode-line string from PAYLOAD alist."
  (if (not (eq (alist-get 'active payload) t))
      ""
    (let* ((playing (eq (alist-get 'playing payload) t))
           (speed (or (alist-get 'speed payload) 1.0))
           (time-ms (or (alist-get 'timeMs payload) 0))
           (dur-ms (or (alist-get 'durationMs payload) 0))
           (title (or (alist-get 'sectionTitle payload) ""))
           (looping (eq (alist-get 'looping payload) t))
           (pending (or (alist-get 'pendingCheckpoints payload) 0)))
      (format " [%s %.2gx %s/%s%s%s%s]"
              (if playing "▶" "⏸")
              speed
              (infocast--format-clock time-ms)
              (infocast--format-clock dur-ms)
              (if looping " ↻" "")
              (if (> pending 0) (format " · %d cp" pending) "")
              (if (string-empty-p title) "" (format " · %s" (truncate-string-to-width title 24 nil nil "…")))))))

(defun infocast--update-ambient-hud (payload)
  "Update `infocast--mode-line-string' from PAYLOAD and refresh mode-line."
  (setq infocast--mode-line-string (infocast-format-ambient-hud payload))
  (force-mode-line-update t))

;; -----------------------------------------------------------------------------
;; Global Ambient Control Socket Client (works from ANY Emacs workspace!)
;; -----------------------------------------------------------------------------

(defun infocast-ctl-send (payload)
  "Send NDJSON control PAYLOAD alist to the running InfoCast daemon.
Returns the parsed JSON response alist, or signals an error if not running."
  (let ((sock-path (infocast--control-socket-path)))
    (unless (file-exists-p sock-path)
      (user-error "InfoCast daemon control socket not found (%s). Run M-x infocast first" sock-path))
    (let* ((response nil)
           (acc "")
           (proc (make-network-process
                  :name "infocast-ctl"
                  :family 'local
                  :service sock-path
                  :coding 'utf-8
                  :noquery t
                  :filter (lambda (_p chunk)
                            (setq acc (concat acc chunk))
                            (when (string-match "\n" acc)
                              (let ((line (substring acc 0 (match-beginning 0))))
                                (setq response
                                      (json-parse-string line :object-type 'alist))))))))
      (unwind-protect
          (progn
            (process-send-string proc (concat (json-encode payload) "\n"))
            (let ((deadline (+ (float-time) 1.5)))
              (while (and (null response) (< (float-time) deadline))
                (accept-process-output proc 0.05)))
            (or response '((ok . :json-false) (error . "timeout"))))
        (when (process-live-p proc)
          (delete-process proc))))))

;; -----------------------------------------------------------------------------
;; Capability-Scoped RPC Handlers (zero generic `eval')
;; -----------------------------------------------------------------------------

(defun infocast-register-handlers ()
  "Register all capability-scoped `infocast.*' RPC handlers on `effect-ui-commands'."
  (effect-ui-commands-register
   "infocast.renderTextStage"
   (lambda (conn req-id _mount-id args)
     (infocast-stage-render-text args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.showRepoAnchor"
   (lambda (conn req-id _mount-id args)
     (infocast-stage-show-repo-anchor args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.renderVisualStage"
   (lambda (conn req-id _mount-id args)
     (infocast-stage-render-visual args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.showPdfAnchor"
   (lambda (conn req-id _mount-id args)
     (infocast-stage-show-pdf-anchor args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.renderCanvasStage"
   (lambda (conn req-id _mount-id args)
     (infocast-stage-render-canvas args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.openExercise"
   (lambda (conn req-id _mount-id args)
     (infocast-exercise-open args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.askTutor"
   (lambda (conn req-id _mount-id args)
     (let ((res (infocast-tutor-ask args)))
       (effect-ui-protocol-send-cmd-result conn req-id res))))

  (effect-ui-commands-register
   "infocast.listOrgBacklinks"
   (lambda (conn req-id _mount-id args)
     (let ((res (infocast-org-list-backlinks
                 (alist-get 'courseId args)
                 (alist-get 'sectionId args)
                 (alist-get 'concepts args))))
       (effect-ui-protocol-send-cmd-result conn req-id res))))

  (effect-ui-commands-register
   "infocast.openOrgNode"
   (lambda (conn req-id _mount-id args)
     (infocast-org-open-node args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.copyOrgLink"
   (lambda (conn req-id _mount-id args)
     (infocast-org-copy-link
      (alist-get 'uri args)
      (alist-get 'description args))
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.updateAmbientHud"
   (lambda (conn req-id _mount-id args)
     (infocast--update-ambient-hud args)
     (effect-ui-protocol-send-cmd-result conn req-id t)))

  (effect-ui-commands-register
   "infocast.clearStage"
   (lambda (conn req-id _mount-id _args)
     (infocast-stage-clear)
     (effect-ui-protocol-send-cmd-result conn req-id t))))

;; -----------------------------------------------------------------------------
;; Global Ambient Commands & Repeatable `C-c I' Transport Map
;; -----------------------------------------------------------------------------

(defun infocast-global-toggle-play ()
  "Toggle InfoCast playback from any Emacs buffer or workspace."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "togglePlay")))))
    (message "InfoCast: %s (%.2gx)"
             (if (eq (alist-get 'playing res) t) "▶ Playing" "⏸ Paused")
             (or (alist-get 'speed res) 1.0))))

(defun infocast-global-scrub-back ()
  "Scrub InfoCast backward 5 seconds from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "seekDelta") (deltaMs . -5000)))))
    (message "InfoCast: %s" (infocast--format-clock (alist-get 'timeMs res)))))

(defun infocast-global-scrub-forward ()
  "Scrub InfoCast forward 5 seconds from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "seekDelta") (deltaMs . 5000)))))
    (message "InfoCast: %s" (infocast--format-clock (alist-get 'timeMs res)))))

(defun infocast-global-scrub-back-large ()
  "Scrub InfoCast backward 30 seconds from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "seekDelta") (deltaMs . -30000)))))
    (message "InfoCast: %s" (infocast--format-clock (alist-get 'timeMs res)))))

(defun infocast-global-scrub-forward-large ()
  "Scrub InfoCast forward 30 seconds from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "seekDelta") (deltaMs . 30000)))))
    (message "InfoCast: %s" (infocast--format-clock (alist-get 'timeMs res)))))

(defun infocast-global-rewind-sentence ()
  "Rewind InfoCast to the start of the current (or previous) sentence."
  (interactive)
  (infocast-ctl-send '((cmd . "rewindSentence")))
  (message "InfoCast: rewound sentence"))

(defun infocast-global-prev-cue ()
  "Step InfoCast to the previous cue from anywhere."
  (interactive)
  (infocast-ctl-send '((cmd . "stepCue") (delta . -1))))

(defun infocast-global-next-cue ()
  "Step InfoCast to the next cue from anywhere."
  (interactive)
  (infocast-ctl-send '((cmd . "stepCue") (delta . 1))))

(defun infocast-global-speed-down ()
  "Decrease InfoCast playback speed by 0.1x from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "adjustSpeed") (delta . -0.1)))))
    (message "InfoCast speed: %.2gx" (or (alist-get 'speed res) 1.0))))

(defun infocast-global-speed-up ()
  "Increase InfoCast playback speed by 0.1x from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "adjustSpeed") (delta . 0.1)))))
    (message "InfoCast speed: %.2gx" (or (alist-get 'speed res) 1.0))))

(defun infocast-global-speed-reset ()
  "Reset InfoCast playback speed to 1.0x from anywhere."
  (interactive)
  (infocast-ctl-send '((cmd . "setSpeed") (speed . 1.0)))
  (message "InfoCast speed: 1.0x"))

(defun infocast-global-pick-speed ()
  "Pick exact InfoCast playback speed via `completing-read' from anywhere."
  (interactive)
  (let* ((choice (completing-read "InfoCast speed: "
                                  '("0.75" "1.0" "1.25" "1.5" "1.75" "2.0" "2.5")
                                  nil t))
         (num (string-to-number choice)))
    (when (> num 0)
      (infocast-ctl-send `((cmd . "setSpeed") (speed . ,num)))
      (message "InfoCast speed: %.2gx" num))))

(defun infocast-global-toggle-loop ()
  "Toggle A-B sentence loop in InfoCast from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "toggleLoop")))))
    (message "InfoCast sentence loop: %s"
             (if (eq (alist-get 'looping res) t) "ON" "OFF"))))

(defun infocast-global-toggle-listening-mode ()
  "Toggle Focused vs Ambient listening mode from anywhere."
  (interactive)
  (let ((res (infocast-ctl-send '((cmd . "toggleListeningMode")))))
    (message "InfoCast mode: %s" (or (alist-get 'listeningMode res) "focused"))))

(defun infocast-global-drop-bookmark (note)
  "Drop an ambient InfoCast bookmark with optional NOTE without leaving your buffer."
  (interactive "sAmbient bookmark note (optional): ")
  (let ((res (infocast-ctl-send `((cmd . "dropBookmark") (note . ,note)))))
    (message "InfoCast bookmarked moment: %s"
             (or (alist-get 'excerpt (alist-get 'bookmark res)) "saved"))))

(defun infocast-global-copy-org-link ()
  "Copy `[[infocast:...]]' Org link for current spoken moment from anywhere."
  (interactive)
  (infocast-ctl-send '((cmd . "copyOrgLink"))))

(defun infocast-global-ask-tutor (question)
  "Ask InfoCast Tutor QUESTION from any buffer/workspace."
  (interactive "sAsk InfoCast Tutor: ")
  (when (not (string-empty-p question))
    (infocast-ctl-send `((cmd . "askTutor") (question . ,question)))))

(defun infocast-focus-studio ()
  "Pop or switch to the `*InfoCast*' studio buffer."
  (interactive)
  (if-let* ((buf (get-buffer "*InfoCast*")))
      (pop-to-buffer buf)
    (user-error "*InfoCast* buffer is not open; run M-x infocast")))

(defvar-keymap infocast-transport-map
  :doc "Global repeatable ambient transport keymap bound under `infocast-global-prefix'."
  :repeat t
  "SPC" #'infocast-global-toggle-play
  ","   #'infocast-global-scrub-back
  "."   #'infocast-global-scrub-forward
  "b"   #'infocast-global-scrub-back
  "f"   #'infocast-global-scrub-forward
  "<"   #'infocast-global-scrub-back-large
  ">"   #'infocast-global-scrub-forward-large
  "r"   #'infocast-global-rewind-sentence
  "["   #'infocast-global-prev-cue
  "]"   #'infocast-global-next-cue
  "-"   #'infocast-global-speed-down
  "+"   #'infocast-global-speed-up
  "="   #'infocast-global-speed-up
  "0"   #'infocast-global-speed-reset
  "s"   #'infocast-global-pick-speed
  "l"   #'infocast-global-toggle-loop
  "m"   #'infocast-global-toggle-listening-mode
  "k"   #'infocast-global-drop-bookmark
  "y"   #'infocast-global-copy-org-link
  "t"   #'infocast-global-ask-tutor
  "o"   #'infocast-focus-studio)

(defvar infocast-global-mode-map (make-sparse-keymap)
  "Keymap for `infocast-global-mode'.")

;;;###autoload
(define-minor-mode infocast-mode-line-mode
  "Display live InfoCast ambient playback HUD in `global-mode-string'."
  :global t
  :group 'infocast
  (if infocast-mode-line-mode
      (add-to-list 'global-mode-string '(:eval infocast--mode-line-string) t)
    (setq global-mode-string
          (delete '(:eval infocast--mode-line-string) global-mode-string)))
  (force-mode-line-update t))

;;;###autoload
(define-minor-mode infocast-global-mode
  "Enable global ambient InfoCast playback/scrubbing controls under `C-c I'."
  :global t
  :keymap infocast-global-mode-map
  :group 'infocast
  (if infocast-global-mode
      (progn
        (keymap-set infocast-global-mode-map infocast-global-prefix infocast-transport-map)
        (infocast-mode-line-mode 1))
    (keymap-unset infocast-global-mode-map infocast-global-prefix t)
    (infocast-mode-line-mode -1)))

;; -----------------------------------------------------------------------------
;; Studio Launch / Daemon Connection Entry Points
;; -----------------------------------------------------------------------------

(defun infocast--daemon-entry ()
  "Return path to `src/Daemon.ts' inside `infocast-package-root'."
  (unless (and infocast-package-root (file-directory-p infocast-package-root))
    (user-error "Set `infocast-package-root' to your infocast checkout"))
  (let ((entry (expand-file-name "src/Daemon.ts" infocast-package-root)))
    (unless (file-exists-p entry)
      (user-error "Cannot find %s" entry))
    entry))

(defun infocast--resolve-node ()
  "Find `node' executable, checking `exec-path' and NVM installs."
  (or (executable-find "node")
      (car (last (sort (file-expand-wildcards
                        (expand-file-name "~/.config/nvm/versions/node/*/bin/node"))
                       #'string<)))
      "node"))

;;;###autoload
(defun infocast (&optional manifest-path)
  "Launch InfoCast Studio, optionally loading compiled MANIFEST-PATH."
  (interactive)
  (infocast-register-handlers)
  (let* ((entry (infocast--daemon-entry))
         (node-cmd (if (equal infocast-node-command '("node"))
                       (list (infocast--resolve-node))
                     infocast-node-command))
         (cmd (append node-cmd
                      (list entry "--stdio")
                      (when infocast-state-dir
                        (list "--state-dir" (expand-file-name infocast-state-dir)))
                      (when manifest-path
                        (list "--course" (expand-file-name manifest-path))))))
    (when (and infocast--connection
               (effect-ui-connection-process infocast--connection)
               (process-live-p (effect-ui-connection-process infocast--connection)))
      (if (fboundp 'effect-ui-stop)
          (effect-ui-stop infocast--connection)
        (delete-process (effect-ui-connection-process infocast--connection))))
    (let ((default-directory infocast-package-root))
      (setq infocast--connection
            (effect-ui-start-process "infocast" cmd)))
    (infocast-global-mode 1)
    (message "Started InfoCast Studio")))

;;;###autoload
(defun infocast-open (course-or-manifest)
  "Open a compiled InfoCast course directory or `manifest.json'."
  (interactive "fInfoCast course dir or manifest.json: ")
  (let* ((expanded (expand-file-name course-or-manifest))
         (manifest (if (file-directory-p expanded)
                       (expand-file-name ".built/manifest.json" expanded)
                     expanded)))
    (unless (file-exists-p manifest)
      (user-error "Compiled manifest not found: %s (run `infocast build <dir> --verify`)" manifest))
    (if (file-exists-p (infocast--control-socket-path))
        (progn
          (infocast-ctl-send `((cmd . "openCourse") (manifestPath . ,manifest)))
          (when (get-buffer "*InfoCast*") (infocast-focus-studio)))
      (infocast manifest))))

;;;###autoload
(defun infocast-connect-daemon (&optional socket-path)
  "Connect to a persistent `infocast' Unix-socket daemon at SOCKET-PATH."
  (interactive)
  (infocast-register-handlers)
  (setq infocast--connection (effect-ui-connect-daemon socket-path))
  (infocast-global-mode 1)
  (message "Connected to InfoCast daemon"))

;;;###autoload
(defun infocast-stop ()
  "Stop the active InfoCast session and clear overlays."
  (interactive)
  (infocast-stage-clear)
  (setq infocast--mode-line-string "")
  (force-mode-line-update t)
  (when infocast--connection
    (effect-ui-stop infocast--connection)
    (setq infocast--connection nil))
  (message "Stopped InfoCast"))

(provide 'infocast)
;;; infocast.el ends here
