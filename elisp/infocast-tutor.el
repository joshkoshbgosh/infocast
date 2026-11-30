;;; infocast-tutor.el --- Contextual `agent-shell' Tutor bridge for InfoCast -*- lexical-binding: t; -*-

;; Copyright (C) 2026
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1"))

;;; Commentary:
;; Delivers structured InfoCast lesson/exercise context packets to an active
;; `agent-shell' buffer using audited public APIs wrapped strictly in
;; `with-current-buffer'. Never touches `agent-shell-permission-responder-function'.
;; Falls back gracefully to a `*InfoCast Tutor Prompt*' buffer if no live
;; `agent-shell' session is running.

;;; Code:

(require 'cl-lib)
(require 'subr-x)

(declare-function agent-shell-buffers "agent-shell")
(declare-function agent-shell-insert "agent-shell")

(defun infocast-tutor--find-shell-buffer (cwd)
  "Find a live `agent-shell' buffer matching CWD, or the first live one."
  (when (fboundp 'agent-shell-buffers)
    (let* ((target-dir (and cwd (file-name-as-directory (expand-file-name cwd))))
           (bufs (cl-remove-if-not #'buffer-live-p (agent-shell-buffers))))
      (or (and target-dir
               (cl-find-if
                (lambda (buf)
                  (with-current-buffer buf
                    (string-prefix-p
                     target-dir
                     (file-name-as-directory (expand-file-name default-directory)))))
                bufs))
          (car bufs)))))

(defun infocast-tutor-ask (args)
  "Send InfoCast Tutor context packet from ARGS to `agent-shell' (or fallback buffer)."
  (let* ((cwd (alist-get 'cwd args))
         (prompt (or (alist-get 'prompt args) ""))
         (shell-buf (infocast-tutor--find-shell-buffer cwd)))
    (if (and shell-buf (fboundp 'agent-shell-insert))
        (progn
          (with-current-buffer shell-buf
            (agent-shell-insert :text prompt :submit t :no-focus t))
          (unless noninteractive
            (display-buffer shell-buf))
          `((delivered . t) (buffer . ,(buffer-name shell-buf))))
      ;; Graceful fallback when no live agent-shell session exists
      (let ((buf (get-buffer-create "*InfoCast Tutor Prompt*")))
        (with-current-buffer buf
          (let ((inhibit-read-only t))
            (erase-buffer)
            (insert prompt)
            (goto-char (point-min))))
        (unless noninteractive
          (display-buffer buf))
        `((delivered . :json-false)
          (buffer . ,(buffer-name buf))
          (note . "No active agent-shell session found; prompt placed in *InfoCast Tutor Prompt*."))))))

(provide 'infocast-tutor)
;;; infocast-tutor.el ends here
