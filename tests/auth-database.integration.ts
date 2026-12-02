import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  AuthUserUnavailableError,
  createAuthRepository,
  isUniqueConstraintError,
} from '../src/modules/auth/auth.repository.js'
import { createAuthTestDatabase } from './helpers/auth-database.js'

const databaseUrl = process.env.AUTH_TEST_DATABASE_URL
const tokenHash = () => randomBytes(32).toString('hex')

test('repositório PostgreSQL aplica migrações e preserva atomicidade das sessões', {
  skip: databaseUrl ? false : 'Defina AUTH_TEST_DATABASE_URL para executar a integração PostgreSQL.',
}, async (t) => {
  assert.ok(databaseUrl)
  const database = await createAuthTestDatabase(databaseUrl)
  t.after(() => database.close())
  const repository = createAuthRepository(database.db)
  const user = await repository.createUser({
    username: 'repository_test',
    email: 'repository@example.invalid',
    passwordHash: 'hash-apenas-para-teste-do-repositorio',
  })
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 86_400_000)

  await t.test('novo usuário mantém padrões e consultas sem ativar 2FA não configurado', async () => {
    assert.equal(user.role, 'USER')
    assert.equal(user.plan, 'FREE')
    assert.equal(user.isEmailVerified, false)
    assert.equal(user.isAgeVerified, false)
    assert.equal(user.twoFactorEnabled, false)
    assert.equal((await repository.findUserByEmail(user.email))?.id, user.id)
    assert.equal((await repository.findUserById(user.id))?.username, user.username)
    assert.equal(await repository.findUserById(randomUUID()), undefined)
  })

  await t.test('unicidade de username e e-mail é reconhecida pelo erro do driver', async () => {
    await assert.rejects(repository.createUser({
      username: user.username,
      email: 'another@example.invalid',
      passwordHash: 'fixture',
    }), isUniqueConstraintError)
    await assert.rejects(repository.createUser({
      username: 'another_user',
      email: user.email,
      passwordHash: 'fixture',
    }), isUniqueConstraintError)
  })

  await t.test('hash de refresh token não pode identificar duas sessões', async () => {
    const hash = tokenHash()
    await repository.createSession({ id: randomUUID(), userId: user.id, tokenHash: hash, expiresAt })
    await assert.rejects(repository.createSession({
      id: randomUUID(), userId: user.id, tokenHash: hash, expiresAt,
    }), isUniqueConstraintError)
    await repository.deleteSession(hash)
  })

  await t.test('duas renovações concorrentes consomem o token antigo apenas uma vez', async () => {
    const oldHash = tokenHash()
    const firstId = randomUUID()
    await repository.createSession({ id: firstId, userId: user.id, tokenHash: oldHash, expiresAt })
    assert.equal(await repository.isSessionActive(firstId, user.id, now), true)

    const nextA = { id: randomUUID(), tokenHash: tokenHash(), expiresAt }
    const nextB = { id: randomUUID(), tokenHash: tokenHash(), expiresAt }
    const rotations = await Promise.all([
      repository.rotateSession(oldHash, nextA, now),
      repository.rotateSession(oldHash, nextB, now),
    ])
    assert.equal(rotations.filter(Boolean).length, 1)
    assert.equal(await repository.isSessionActive(firstId, user.id, now), false)
    const winner = rotations[0] ? nextA : nextB
    const loser = rotations[0] ? nextB : nextA
    assert.equal(await repository.isSessionActive(winner.id, user.id, now), true)
    assert.equal(await repository.isSessionActive(loser.id, user.id, now), false)
    assert.equal(await repository.rotateSession(oldHash, { id: randomUUID(), tokenHash: tokenHash(), expiresAt }, now), undefined)

    await repository.deleteSession(winner.tokenHash)
    assert.equal(await repository.isSessionActive(winner.id, user.id, now), false)
  })

  await t.test('erro ao inserir substituto desfaz a remoção da sessão anterior', async () => {
    const old = { id: randomUUID(), userId: user.id, tokenHash: tokenHash(), expiresAt }
    const other = { id: randomUUID(), userId: user.id, tokenHash: tokenHash(), expiresAt }
    await repository.createSession(old)
    await repository.createSession(other)
    await assert.rejects(repository.rotateSession(old.tokenHash, {
      id: other.id, tokenHash: tokenHash(), expiresAt,
    }, now), isUniqueConstraintError)
    assert.equal(await repository.isSessionActive(old.id, user.id, now), true)
    await repository.deleteSession(old.tokenHash)
    await repository.deleteSession(other.tokenHash)
  })

  await t.test('sessões expiradas ou pertencentes a outro usuário não autorizam acesso', async () => {
    const id = randomUUID()
    const hash = tokenHash()
    await repository.createSession({
      id, userId: user.id, tokenHash: hash, expiresAt: new Date(now.getTime() - 1_000),
    })
    assert.equal(await repository.isSessionActive(id, user.id, now), false)
    assert.equal(await repository.isSessionActive(id, randomUUID(), now), false)
    assert.equal(await repository.rotateSession(hash, {
      id: randomUUID(), tokenHash: tokenHash(), expiresAt,
    }, now), undefined)
    await repository.deleteSession(hash)
  })

  await t.test('expiração usa instantes absolutos para horários UTC e UTC-3', async () => {
    const metadata = await database.pool.query<{ data_type: string }>(
      `SELECT data_type FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'refresh_tokens' AND column_name = 'expires_at'`,
      [database.schemaName],
    )
    assert.equal(metadata.rows[0]?.data_type, 'timestamp with time zone')
    const id = randomUUID()
    const hash = tokenHash()
    const expiration = new Date('2030-05-17T12:00:00.000Z')
    await repository.createSession({ id, userId: user.id, tokenHash: hash, expiresAt: expiration })
    const equalInstants = await database.pool.query<{ utc: boolean; sao_paulo: boolean }>(
      `SELECT expires_at = $1::timestamptz AS utc, expires_at = $2::timestamptz AS sao_paulo
       FROM refresh_tokens WHERE id = $3`,
      ['2030-05-17T12:00:00Z', '2030-05-17T09:00:00-03:00', id],
    )
    assert.deepEqual(equalInstants.rows[0], { utc: true, sao_paulo: true })
    for (const current of ['2030-05-17T12:01:00Z', '2030-05-17T09:01:00-03:00']) {
      const instant = new Date(current)
      assert.equal(await repository.isSessionActive(id, user.id, instant), false)
      assert.equal(await repository.rotateSession(hash, {
        id: randomUUID(), tokenHash: tokenHash(), expiresAt,
      }, instant), undefined)
    }
    await repository.deleteSession(hash)
  })

  await t.test('2FA existente permanece ativo e bloqueia emissão, acesso e renovação nesta etapa', async () => {
    const session = { id: randomUUID(), userId: user.id, tokenHash: tokenHash(), expiresAt }
    await repository.createSession(session)
    await database.pool.query('UPDATE users SET two_factor_enabled = true WHERE id = $1', [user.id])
    assert.equal((await repository.findUserById(user.id))?.twoFactorEnabled, true)
    assert.equal(await repository.isSessionActive(session.id, user.id, now), false)
    assert.equal(await repository.rotateSession(session.tokenHash, {
      id: randomUUID(), tokenHash: tokenHash(), expiresAt,
    }, now), undefined)
    await assert.rejects(repository.createSession({
      id: randomUUID(), userId: user.id, tokenHash: tokenHash(), expiresAt,
    }), AuthUserUnavailableError)
    assert.equal((await repository.findUserById(user.id))?.twoFactorEnabled, true)
    await database.pool.query('UPDATE users SET two_factor_enabled = false WHERE id = $1', [user.id])
    await repository.deleteSession(session.tokenHash)
  })

  await t.test('usuário desativado perde acesso e não recebe novas sessões', async () => {
    const session = { id: randomUUID(), userId: user.id, tokenHash: tokenHash(), expiresAt }
    await repository.createSession(session)
    await database.pool.query('UPDATE users SET scheduled_deletion_at = now() WHERE id = $1', [user.id])
    assert.equal(await repository.isSessionActive(session.id, user.id, now), false)
    assert.equal(await repository.rotateSession(session.tokenHash, {
      id: randomUUID(), tokenHash: tokenHash(), expiresAt,
    }, now), undefined)
    await assert.rejects(repository.createSession({
      id: randomUUID(), userId: user.id, tokenHash: tokenHash(), expiresAt,
    }), AuthUserUnavailableError)
  })
})
