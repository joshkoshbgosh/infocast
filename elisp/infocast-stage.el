;;; infocast-stage.el --- Multi-modal right-pane stage renderers for InfoCast -*- lexical-binding: t; -*-

;; Copyright (C) 2026
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1"))
;; Keywords: education, multimedia, tools

;;; Commentary:
;; Renders InfoCast's synchronized right-pane stages natively in Emacs:
;; - Synthetic `code`, `prose`, and `table` buffers (major-mode syntax,
;;   `shadow` dimming overlays on unfocused lines, brief highlight on changed
;;   lines, inline callout `after-string` overlays, optional `org-remark` link)
;; - Real codebase walkthroughs (`repo` stage, strictly read-only overlays)
;; - Vector/image stages (`svg`, `diagram`, `math`, `plot`, `score`, `concept-graph`)
;; - PDF papers/textbooks (`pdf-view-mode` when `pdf-tools` is available)
;; - Interactive HTML5 Canvas applets (`embr-browse` when `embr` is available)

;;; Code:

(require 'cl-lib)
(require 'subr-x)

(defgroup infocast-stage nil
  "Multi-modal right-pane stage renderer for InfoCast."
  :group 'infocast
  :prefix "infocast-stage-")

(defface infocast-stage-callout-info
  '((t :inherit font-lock-doc-face :slant italic))
  "Face for info callout overlays."
  :group 'infocast-stage)

(defface infocast-stage-callout-warn
  '((t :inherit warning :weight bold))
  "Face for warning callout overlays."
  :group 'infocast-stage)

(defface infocast-stage-callout-type
  '((t :inherit font-lock-type-face :slant italic))
  "Face for type callout overlays."
  :group 'infocast-stage)

(defface infocast-stage-callout-note
  '((t :inherit font-lock-comment-face :slant italic))
  "Face for note callout overlays."
  :group 'infocast-stage)

(defface infocast-stage-changed
  '((t :inherit diff-refine-added))
  "Face briefly highlighting morphed/changed lines in synthetic stages."
  :group 'infocast-stage)

(defvar-local infocast-stage--overlays nil
  "Active overlays created by InfoCast in this buffer.")

(defvar-local infocast-stage-current-link nil
  "Latest `infocast:' Org URI associated with this stage buffer (for `org-remark').")

(defvar infocast-stage--buffer-name "*InfoCast Stage*"
  "Name of the managed synthetic text stage buffer.")

(defvar infocast-stage--visual-buffer-name "*InfoCast Visual*"
  "Name of the managed SVG/image visual stage buffer.")

(defun infocast-stage--clear-buffer-overlays (&optional buf)
  "Remove InfoCast overlays in BUF (defaults to `current-buffer')."
  (with-current-buffer (or buf (current-buffer))
    (dolist (ov infocast-stage--overlays)
      (when (overlayp ov) (delete-overlay ov)))
    (setq infocast-stage--overlays nil)))

(defun infocast-stage--callout-face (style)
  "Return face symbol for callout STYLE string."
  (pcase style
    ("warn" 'infocast-stage-callout-warn)
    ("type" 'infocast-stage-callout-type)
    ("note" 'infocast-stage-callout-note)
    (_ 'infocast-stage-callout-info)))

(defun infocast-stage--callout-prefix (style)
  "Return visual glyph prefix for callout STYLE."
  (pcase style
    ("warn" "⚠")
    ("type" "τ")
    ("note" "✎")
    (_ "ℹ")))

(defun infocast-stage--pick-major-mode (lang)
  "Return best available major mode function for LANG."
  (let ((candidates
         (pcase (downcase (or lang ""))
           ((or "ts" "typescript") '(typescript-ts-mode typescript-mode js-mode))
           ((or "tsx") '(tsx-ts-mode typescript-ts-mode js-mode))
           ((or "js" "javascript") '(js-ts-mode js-mode))
           ((or "py" "python") '(python-ts-mode python-mode))
           ((or "rs" "rust") '(rust-ts-mode rust-mode prog-mode))
           ((or "elisp" "emacs-lisp") '(emacs-lisp-mode))
           ((or "org") '(org-mode text-mode))
           ((or "md" "markdown") '(markdown-mode text-mode))
           ((or "sh" "bash") '(bash-ts-mode sh-mode))
           (_ '(prog-mode text-mode)))))
    (or (cl-find-if #'fboundp candidates) #'fundamental-mode)))

(defun infocast-stage--display-in-stage-window (buffer)
  "Display BUFFER in the right-hand stage window if `*InfoCast*' is visible."
  (let ((studio-win (get-buffer-window "*InfoCast*" t)))
    (cond
     (studio-win
      (let ((target-win (or (window-in-direction 'right studio-win)
                            (when (> (length (window-list (window-frame studio-win))) 1)
                              (next-window studio-win))
                            (split-window-right))))
        (set-window-buffer target-win buffer)
        target-win))
     (t
      ;; In ambient mode (*InfoCast* not visible), do NOT steal focus or pop windows!
      nil))))

(defun infocast-stage--apply-line-overlays (line-ranges callouts)
  "Apply dimming, change-highlight, and CALLOUTS overlays using LINE-RANGES."
  (let ((id-to-range (make-hash-table :test #'equal))
        (first-focused-pos nil))
    (dolist (entry line-ranges)
      (let* ((id (plist-get entry :id))
             (beg (plist-get entry :beg))
             (end (plist-get entry :end))
             (focused (plist-get entry :focused))
             (changed (plist-get entry :changed)))
        (puthash id (cons beg end) id-to-range)
        (when (and focused (null first-focused-pos))
          (setq first-focused-pos beg))
        (unless focused
          (let ((ov (make-overlay beg end)))
            (overlay-put ov 'face 'shadow)
            (overlay-put ov 'infocast-overlay t)
            (push ov infocast-stage--overlays)))
        (when changed
          (let ((ov (make-overlay beg end)))
            (overlay-put ov 'face 'infocast-stage-changed)
            (overlay-put ov 'infocast-overlay t)
            (push ov infocast-stage--overlays)))))
    (dolist (co callouts)
      (let* ((target (alist-get 'target co))
             (text (alist-get 'text co))
             (style (alist-get 'style co))
             (range (gethash target id-to-range)))
        (when range
          (let* ((ov (make-overlay (cdr range) (cdr range)))
                 (label (propertize
                         (format "\n    ╰─▶ %s %s"
                                 (infocast-stage--callout-prefix style)
                                 text)
                         'face (infocast-stage--callout-face style))))
            (overlay-put ov 'after-string label)
            (overlay-put ov 'infocast-overlay t)
            (push ov infocast-stage--overlays)))))
    first-focused-pos))

(defun infocast-stage-render-text (args)
  "Render synthetic `code', `prose', or `table' stage described by ARGS."
  (let* ((title (or (alist-get 'title args) (alist-get 'stageId args) "Stage"))
         (stage-kind (or (alist-get 'stageKind args) "code"))
         (lang (or (alist-get 'lang args) "text"))
         (lines (append (alist-get 'lines args) nil))
         (callouts (append (alist-get 'callouts args) nil))
         (infocast-link (alist-get 'infocastLink args))
         (buf (get-buffer-create infocast-stage--buffer-name))
         (mode-fn (infocast-stage--pick-major-mode lang)))
    (with-current-buffer buf
      (let ((inhibit-read-only t))
        (infocast-stage--clear-buffer-overlays buf)
        (erase-buffer)
        (unless (eq major-mode mode-fn)
          (ignore-errors (funcall mode-fn)))
        (let ((ranges nil))
          (dolist (ln lines)
            (let ((beg (point))
                  (text (or (alist-get 'text ln) "")))
              (insert text)
              (let ((end (point)))
                (push (list :id (alist-get 'id ln)
                            :beg beg
                            :end end
                            :focused (not (eq (alist-get 'focused ln) :json-false))
                            :changed (eq (alist-get 'changed ln) t))
                      ranges))
              (insert "\n")))
          (setq ranges (nreverse ranges))
          (setq-local infocast-stage-current-link infocast-link)
          (setq-local header-line-format
                      (format " InfoCast Stage [%s]: %s" stage-kind title))
          (let ((focus-pos (infocast-stage--apply-line-overlays ranges callouts)))
            (goto-char (or focus-pos (point-min))))
          (setq buffer-read-only t))))
    (when-let* ((win (infocast-stage--display-in-stage-window buf)))
      (with-selected-window win
        (ignore-errors (recenter))))
    buf))

(defun infocast-stage-show-repo-anchor (args)
  "Open a real repository file read-only with focus dimming overlays per ARGS."
  (let* ((repo-root (expand-file-name (or (alist-get 'repoRoot args) "")))
         (rel-path (or (alist-get 'filePath args) ""))
         (full-path (expand-file-name rel-path repo-root))
         (start-line (alist-get 'startLine args))
         (end-line (alist-get 'endLine args))
         (symbol (alist-get 'symbol args))
         (callouts (append (alist-get 'callouts args) nil)))
    (unless (file-exists-p full-path)
      (error "Repo stage file not found: %s" full-path))
    (let ((buf (find-file-noselect full-path)))
      (with-current-buffer buf
        (infocast-stage--clear-buffer-overlays buf)
        (view-mode 1)
        (let* ((s-line
                (cond
                 (start-line start-line)
                 ((and symbol (not (string-empty-p symbol)))
                  (save-excursion
                    (goto-char (point-min))
                    (if (search-forward symbol nil t)
                        (line-number-at-pos)
                      1)))
                 (t 1)))
               (e-line (or end-line (+ s-line 20))))
          (goto-char (point-min))
          (forward-line (max 0 (1- s-line)))
          (let ((focus-beg (line-beginning-position)))
            (forward-line (max 1 (- e-line s-line)))
            (let ((focus-end (line-end-position)))
              (when (> focus-beg (point-min))
                (let ((ov (make-overlay (point-min) focus-beg)))
                  (overlay-put ov 'face 'shadow)
                  (overlay-put ov 'infocast-overlay t)
                  (push ov infocast-stage--overlays)))
              (when (< focus-end (point-max))
                (let ((ov (make-overlay (min (point-max) (1+ focus-end)) (point-max))))
                  (overlay-put ov 'face 'shadow)
                  (overlay-put ov 'infocast-overlay t)
                  (push ov infocast-stage--overlays)))
              (dolist (co callouts)
                (let* ((ov (make-overlay focus-end focus-end))
                       (label (propertize
                               (format "\n    ╰─▶ %s %s"
                                       (infocast-stage--callout-prefix (alist-get 'style co))
                                       (alist-get 'text co))
                               'face (infocast-stage--callout-face (alist-get 'style co)))))
                  (overlay-put ov 'after-string label)
                  (overlay-put ov 'infocast-overlay t)
                  (push ov infocast-stage--overlays)))
              (goto-char focus-beg)))))
      (when-let* ((win (infocast-stage--display-in-stage-window buf)))
        (with-selected-window win
          (ignore-errors (recenter))))
      buf)))

(defun infocast-stage-render-visual (args)
  "Display compiled SVG/image stage specified by ARGS."
  (let* ((media-path (alist-get 'mediaPath args))
         (title (or (alist-get 'title args) (alist-get 'stageId args) "Visual"))
         (stage-kind (or (alist-get 'stageKind args) "svg"))
         (buf (get-buffer-create infocast-stage--visual-buffer-name)))
    (unless (and media-path (file-exists-p media-path))
      (error "Visual stage media missing: %s" media-path))
    (with-current-buffer buf
      (let ((inhibit-read-only t))
        (erase-buffer)
        (if (and (display-graphic-p) (fboundp 'create-image))
            (progn
              (insert-image (create-image media-path nil nil :max-width 900))
              (insert "\n"))
          (insert-file-contents media-path))
        (setq-local header-line-format
                    (format " InfoCast Visual [%s]: %s" stage-kind title))
        (goto-char (point-min))
        (setq buffer-read-only t)))
    (infocast-stage--display-in-stage-window buf)
    buf))

(defun infocast-stage-show-pdf-anchor (args)
  "Open PDF stage at page/region in `pdf-view-mode' when available."
  (let* ((pdf-path (expand-file-name (or (alist-get 'pdfPath args) "")))
         (page (or (alist-get 'page args) 1))
         (infocast-link (alist-get 'infocastLink args)))
    (unless (file-exists-p pdf-path)
      (error "PDF stage file not found: %s" pdf-path))
    (let ((buf (find-file-noselect pdf-path)))
      (with-current-buffer buf
        (setq-local infocast-stage-current-link infocast-link)
        (when (fboundp 'pdf-view-goto-page)
          (ignore-errors (pdf-view-goto-page page))))
      (infocast-stage--display-in-stage-window buf)
      buf)))

(defun infocast-stage-render-canvas (args)
  "Open interactive HTML5 Canvas stage in `embr' or clean fallback buffer."
  (let* ((html-path (alist-get 'htmlPath args))
         (title (or (alist-get 'title args) "Interactive Canvas"))
         (fallback (or (alist-get 'fallbackText args)
                       "Interactive HTML5 Canvas stage (requires embr.el).")))
    (if (and html-path (file-exists-p html-path) (fboundp 'embr-browse) (not noninteractive))
        (embr-browse (concat "file://" (expand-file-name html-path)))
      (let ((buf (get-buffer-create "*InfoCast Canvas*")))
        (with-current-buffer buf
          (let ((inhibit-read-only t))
            (erase-buffer)
            (insert (format "InfoCast Canvas Stage: %s\n\n%s\n" title fallback))
            (when html-path
              (insert (format "\nApplet path: %s\n" html-path)))
            (setq buffer-read-only t)))
        (infocast-stage--display-in-stage-window buf)
        buf))))

(defun infocast-stage-clear ()
  "Clear InfoCast overlays across open stage buffers."
  (interactive)
  (dolist (buf (buffer-list))
    (with-current-buffer buf
      (when infocast-stage--overlays
        (infocast-stage--clear-buffer-overlays buf)))))

(provide 'infocast-stage)
;;; infocast-stage.el ends here
