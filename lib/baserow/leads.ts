/*
 * Leads table of Baserow: the one wrapper every surface writes a lead through.
 *
 * The table id comes from the server environment, always the same variable; a deployment without it
 * answers `not-configured` without a network call, so a preview or a test keeps working. The booking
 * routes write a booking lead and the contact form writes a message, both through here, so the
 * variable, the failure codes and the shape of a write are stated once.
 */

import { readEnvValue } from '@/lib/env/env'
import {
  createBaserowRow,
  updateBaserowRow,
  type BaserowFieldCheck,
  type BaserowFields,
  type BaserowResult,
} from './baserow'

/** Arguments of {@link createLeadRow}. */
export type CreateLeadRowInput = {
  /** Columns of the new row, as the caller's own field builder wrote them. */
  readonly fields: BaserowFields
  /**
   * Columns the create must give back with the value it sent, so a misnamed one is reported instead
   * of storing a row with an empty cell.
   */
  readonly verifyFields: readonly BaserowFieldCheck[]
}

/**
 * Creates one row in the leads table.
 *
 * The caller builds the fields and names the columns it cannot lose; this wrapper owns the table id
 * and the failure codes. A create that loses a verified column comes back as `schema-mismatch` with
 * the id of the row that was created, so the caller can keep the row reachable and tell Mel.
 *
 * @param input Fields of the new row and the columns to verify.
 * @returns The id of the created row, or a non-personal failure code.
 */
export const createLeadRow = async ({ fields, verifyFields }: CreateLeadRowInput): Promise<BaserowResult> => {
  const tableId = readEnvValue('BASEROW_LEADS_TABLE_ID')
  if (tableId === undefined) return { ok: false, error: 'not-configured' }

  return createBaserowRow({ tableId, fields, verifyFields })
}

/** Arguments of {@link updateLeadRow}. */
export type UpdateLeadRowInput = {
  /**
   * Row id the caller read back, or `undefined` when the event never carried one. A value that is
   * not a plain numeric id counts as absent: it can only come from a property this application did
   * not write.
   */
  readonly leadRowId: string | number | undefined
  /** Fields to change. Fields left out keep the value they hold. */
  readonly fields: BaserowFields
}

/**
 * Updates one existing row of the leads table.
 *
 * A caller without a usable row id gets `missing-row`, never `not-configured`: the environment is
 * fine, the event simply has no leads row to update. Both cases leave the calendar as the source of
 * truth and never change what the visitor was told.
 *
 * @param input Row id the event carries and the fields to change.
 * @returns The id of the updated row, or a non-personal failure code.
 */
export const updateLeadRow = async ({ leadRowId, fields }: UpdateLeadRowInput): Promise<BaserowResult> => {
  const tableId = readEnvValue('BASEROW_LEADS_TABLE_ID')
  if (tableId === undefined) return { ok: false, error: 'not-configured' }

  if (leadRowId === undefined) return { ok: false, error: 'missing-row' }
  const rowId = Number(leadRowId)
  if (!Number.isInteger(rowId) || rowId <= 0) return { ok: false, error: 'missing-row' }

  return updateBaserowRow({ tableId, rowId, fields })
}
