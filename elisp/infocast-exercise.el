;;; infocast-exercise.el --- Hands-on coding & Feynman assignment minor mode -*- lexical-binding: t; -*-

;; Copyright (C) 2026
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1"))

;;; Commentary:
;; Minor mode active inside materialized InfoCast coding & Feynman teach-back
;; assignment buffers:
;; - `C-c C-c' Run assignment check (`infocast-exercise-check')
;; - `C-c C-h' Reveal next progressive hint (`infocast-exercise-hint')
;; - `C-c C-r' Reset assignment workspace to starter (`infocast-exercise-reset')
;; - `C-c C-t' Ask Tutor with current exercise context (`infocast-exercise-ask-tutor')

;;; Code:

(require 'infocast-stage)

(declare-function infocast-ctl-send "infocast")

(defvar-local infocast-exercise--course-id nil)
(defvar-local infocast-exercise--assignment-id nil)
(defvar-local infocast-exercise--kind nil)
(defvar-local infocast-exercise--title nil)

(defun infocast-exercise-check ()
  "Save buffer and run InfoCast check for the active assignment."
  (interactive)
  (when (buffer-modified-p)
    (save-buffer))
  (if (and infocast-exercise--assignment-id (fboundp 'infocast-ctl-send))
      (let ((res (infocast-ctl-send
                  `((cmd . "checkAssignment")
                    (assignmentId . ,infocast-exercise--assignment-id)))))
        (message "InfoCast check: %s"
                 (if (eq (alist-get 'passed res) t) "PASSED ✓" "FAILED ✗")))
    (user-error "Not inside an active InfoCast assignment workspace")))

(defun infocast-exercise-hint ()
  "Reveal the next progressive hint for the active assignment."
  (interactive)
  (if (and infocast-exercise--assignment-id (fboundp 'infocast-ctl-send))
      (let* ((res (infocast-ctl-send
                   `((cmd . "revealHint")
                     (assignmentId . ,infocast-exercise--assignment-id))))
             (hint (alist-get 'hint res)))
        (message "InfoCast Hint: %s" (or hint "No more hints available.")))
    (user-error "Not inside an active InfoCast assignment workspace")))

(defun infocast-exercise-reset ()
  "Reset the active assignment workspace back to starter files."
  (interactive)
  (when (and infocast-exercise--assignment-id
             (fboundp 'infocast-ctl-send)
             (y-or-n-p (format "Reset assignment '%s' to starter files? "
                               infocast-exercise--title)))
    (infocast-ctl-send
     `((cmd . "resetAssignment")
       (assignmentId . ,infocast-exercise--assignment-id)))
    (revert-buffer t t t)
    (message "InfoCast assignment reset to starter.")))

(defun infocast-exercise-ask-tutor (question)
  "Ask the InfoCast Tutor QUESTION with current lesson & exercise context."
  (interactive "sAsk InfoCast Tutor: ")
  (when (and (fboundp 'infocast-ctl-send) (not (string-empty-p question)))
    (infocast-ctl-send `((cmd . "askTutor") (question . ,question)))))

(defvar-keymap infocast-exercise-mode-map
  :doc "Keymap for `infocast-exercise-mode'."
  "C-c C-c" #'infocast-exercise-check
  "C-c C-h" #'infocast-exercise-hint
  "C-c C-r" #'infocast-exercise-reset
  "C-c C-t" #'infocast-exercise-ask-tutor)

(define-minor-mode infocast-exercise-mode
  "Minor mode for InfoCast hands-on coding and Feynman teach-back assignments."
  :lighter " InfoCast-Ex"
  :keymap infocast-exercise-mode-map
  (when infocast-exercise-mode
    (setq-local header-line-format
                (format " InfoCast Assignment [%s]: %s  |  C-c C-c check · C-c C-h hint · C-c C-r reset · C-c C-t tutor"
                        (or infocast-exercise--kind "coding")
                        (or infocast-exercise--title "Exercise")))))

(defun infocast-exercise-open (args)
  "Open materialized assignment buffer described by ARGS."
  (let* ((entry-path (alist-get 'entryFilePath args))
         (course-id (alist-get 'courseId args))
         (assignment-id (alist-get 'assignmentId args))
         (kind (alist-get 'kind args))
         (title (alist-get 'title args)))
    (unless (and entry-path (file-exists-p entry-path))
      (error "Exercise entry file missing: %s" entry-path))
    (let ((buf (find-file-noselect entry-path)))
      (with-current-buffer buf
        (setq-local infocast-exercise--course-id course-id)
        (setq-local infocast-exercise--assignment-id assignment-id)
        (setq-local infocast-exercise--kind kind)
        (setq-local infocast-exercise--title title)
        (infocast-exercise-mode 1))
      (or (infocast-stage--display-in-stage-window buf)
          (pop-to-buffer buf))
      buf)))

(provide 'infocast-exercise)
;;; infocast-exercise.el ends here
