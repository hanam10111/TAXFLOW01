-- CreateIndex
CREATE INDEX IF NOT EXISTS "checklist_template_items_templateId_idx" ON "checklist_template_items"("templateId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "checklist_templates_taskTypeId_idx" ON "checklist_templates"("taskTypeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "comments_authorId_idx" ON "comments"("authorId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "comments_parentId_idx" ON "comments"("parentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "company_tags_tagId_idx" ON "company_tags"("tagId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "documents_checklistItemId_idx" ON "documents"("checklistItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "role_permissions_permissionId_idx" ON "role_permissions"("permissionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "subscriptions_planKey_idx" ON "subscriptions"("planKey");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "task_required_documents_categoryId_idx" ON "task_required_documents"("categoryId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "task_tags_tagId_idx" ON "task_tags"("tagId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "task_templates_checklistTemplateId_idx" ON "task_templates"("checklistTemplateId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "task_type_required_docs_categoryId_idx" ON "task_type_required_docs"("categoryId");

