;;; infocast-org.el --- Day-1 Org-mode, Org-roam & org-remark integration -*- lexical-binding: t; -*-

;; Copyright (C) 2026
;; Version: 0.1.0
;; Package-Requires: ((emacs "29.1"))

;;; Commentary:
;; Provides:
;; 1. Custom `infocast:' Org link protocol (`org-link-set-parameters')
;; 2. `org-store-link' support capturing the exact spoken word/cue moment
;; 3. Read-only Org-roam backlink discovery (`infocast-org-list-backlinks')
;; 4. User-initiated Org-roam node open/create (`infocast-org-open-node')
;; 5. Optional `org-remark' annotation backlink helper (never writes to the
;;    Org vault unprompted!)

;;; Code:

(require 'ol)
(require 'subr-x)

(declare-function infocast-ctl-send "infocast")
(declare-function infocast-focus-studio "infocast")
(declare-function org-roam-db-query "org-roam-db")
(declare-function org-roam-node-from-id "org-roam-node")
(declare-function org-roam-node-visit "org-roam-node")
(declare-function org-roam-node-find "org-roam-node")

(defvar infocast-org--last-link nil
  "Cons cell `(URI . DESCRIPTION)' of the latest active InfoCast moment.")

(defun infocast-org-set-last-link (uri description)
  "Record latest InfoCast moment URI and DESCRIPTION."
  (setq infocast-org--last-link (cons uri description)))

(defun infocast-org-follow (path &optional _arg)
  "Follow an `infocast:PATH' Org link, seeking to the exact section & word."
  (let ((uri (if (string-prefix-p "infocast:" path) path (concat "infocast:" path))))
    (when (fboundp 'infocast-ctl-send)
      (infocast-ctl-send `((cmd . "openLink") (uri . ,uri))))
    (when (fboundp 'infocast-focus-studio)
      (infocast-focus-studio))
    (message "InfoCast jumped to %s" uri)))

(defun infocast-org-store-link (&optional _interactive?)
  "Store an `infocast:' Org link for the active InfoCast moment."
  (when (or (string= (buffer-name) "*InfoCast*")
            (bound-and-true-p infocast-stage-current-link))
    (let* ((status (and (fboundp 'infocast-ctl-send)
                        (ignore-errors (infocast-ctl-send '((cmd . "status"))))))
           (link-info (alist-get 'orgLink status))
           (uri (or (alist-get 'uri link-info)
                    (bound-and-true-p infocast-stage-current-link)
                    (car infocast-org--last-link)))
           (desc (or (alist-get 'description link-info)
                     (cdr infocast-org--last-link)
                     uri)))
      (when (and uri (not (string-empty-p uri)))
        (org-link-store-props
         :type "infocast"
         :link uri
         :description desc)
        t))))

(defun infocast-org-export (path desc format)
  "Export an `infocast:' Org link for FORMAT."
  (let ((label (or desc (concat "infocast:" path))))
    (pcase format
      ('html (format "<span class=\"infocast-link\">%s</span>" label))
      ('md (format "`%s`" label))
      (_ label))))

(defun infocast-org-register-link ()
  "Register the custom `infocast:' Org link protocol."
  (org-link-set-parameters
   "infocast"
   :follow #'infocast-org-follow
   :store #'infocast-org-store-link
   :export #'infocast-org-export))

(defun infocast-org-copy-link (uri description)
  "Copy formatted Org link `[[URI][DESCRIPTION]]' to `kill-ring' and store it."
  (infocast-org-set-last-link uri description)
  (let ((formatted (format "[[%s][%s]]" uri description)))
    (kill-new formatted)
    (push (list uri description) org-stored-links)
    (message "Copied Org link: %s" formatted)
    formatted))

(defun infocast-org-list-backlinks (course-id _section-id concepts)
  "Read-only query to `org-roam-db-query' for nodes linked to COURSE-ID/CONCEPTS.
Returns a vector of alists `((id . ...) (title . ...) (file . ...))' or an
empty vector if `org-roam' is not loaded."
  (if (not (and (featurep 'org-roam) (fboundp 'org-roam-db-query)))
      []
    (let* ((seen (make-hash-table :test #'equal))
           (results nil)
           (like-pattern (format "%%%s%%" course-id))
           (rows (ignore-errors
                   (org-roam-db-query
                    [:select [nodes:id nodes:title nodes:file]
                     :from links
                     :join nodes :on (= links:source nodes:id)
                     :where (and (= links:type "infocast")
                                 (like links:dest $s1))]
                    like-pattern))))
      (dolist (row rows)
        (let ((id (nth 0 row))
              (title (nth 1 row))
              (file (nth 2 row)))
          (unless (gethash id seen)
            (puthash id t seen)
            (push `((id . ,id) (title . ,title) (file . ,file)) results))))
      ;; Also check title matches for concept tags (strictly read-only)
      (dolist (concept (append concepts nil))
        (let ((c-rows (ignore-errors
                        (org-roam-db-query
                         [:select [id title file]
                          :from nodes
                          :where (like title $s1)
                          :limit 5]
                         (format "%%%s%%" concept)))))
          (dolist (row c-rows)
            (let ((id (nth 0 row))
                  (title (nth 1 row))
                  (file (nth 2 row)))
              (unless (gethash id seen)
                (puthash id t seen)
                (push `((id . ,id) (title . ,title) (file . ,file)) results))))))
      (vconcat (nreverse results)))))

(defun infocast-org-open-node (args)
  "User-initiated open/create Org-roam note seeded from ARGS.
Never writes to the Org vault unprompted; stores the `infocast:' link on
`org-stored-links' so the user can insert it with `C-c C-l'."
  (let ((node-id (alist-get 'nodeId args))
        (seed-title (alist-get 'seedTitle args))
        (link (alist-get 'infocastLink args))
        (desc (alist-get 'linkDescription args)))
    (when link
      (infocast-org-set-last-link link (or desc link))
      (push (list link (or desc link)) org-stored-links))
    (cond
     ((and node-id (fboundp 'org-roam-node-from-id) (fboundp 'org-roam-node-visit))
      (when-let* ((node (org-roam-node-from-id node-id)))
        (org-roam-node-visit node)))
     ((fboundp 'org-roam-node-find)
      (org-roam-node-find nil seed-title))
     (t
      (message "InfoCast Org link stored (C-c C-l to insert): %s" (or link ""))))))

;; Register the `infocast:' Org link type immediately on load.
(infocast-org-register-link)

(provide 'infocast-org)
;;; infocast-org.el ends here
