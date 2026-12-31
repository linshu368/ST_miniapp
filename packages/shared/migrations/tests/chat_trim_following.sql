-- Local synthetic users only. No external calls or billing mutations.
INSERT INTO app_core.users(id) VALUES ('10000000-0000-4000-8000-000000000014');
INSERT INTO app_core.characters(id) VALUES ('11000000-0000-4000-8000-000000000014');
INSERT INTO experience.chat_sessions(id,user_id,character_id,title) VALUES
 ('20000000-0000-4000-8000-000000000014','10000000-0000-4000-8000-000000000014','11000000-0000-4000-8000-000000000014','trim test');
INSERT INTO experience.chat_history(user_id,model,user_input,assistant_reply,character_id,session_id,turn_index,revision,status)
 SELECT '10000000-0000-4000-8000-000000000014','test/model','user-'||n,'reply-'||n,
 '11000000-0000-4000-8000-000000000014','20000000-0000-4000-8000-000000000014',n,0,'success' FROM generate_series(1,12) n;
DO $$
DECLARE u uuid:='10000000-0000-4000-8000-000000000014'; s uuid:='20000000-0000-4000-8000-000000000014';
 other uuid:='10000000-0000-4000-8000-000000000003';
 m2 uuid; m8 uuid; m10 uuid; m11 uuid; m12 uuid; b uuid; r jsonb; facts integer;
BEGIN
 SELECT id INTO m2 FROM experience.session_chat_history WHERE session_id=s AND turn_index=2;
 SELECT id INTO m8 FROM experience.session_chat_history WHERE session_id=s AND turn_index=8;
 SELECT id INTO m10 FROM experience.session_chat_history WHERE session_id=s AND turn_index=10;
 SELECT id INTO m11 FROM experience.session_chat_history WHERE session_id=s AND turn_index=11;
 SELECT id INTO m12 FROM experience.session_chat_history WHERE session_id=s AND turn_index=12;
 SELECT count(*) INTO facts FROM experience.chat_history;
 b := (experience.fork_chat_session(u,s,m12,gen_random_uuid(),50)->>'id')::uuid;
 -- 不让改的时候，后面的一条也不能少
 BEGIN PERFORM experience.edit_chat_message_and_trim(other,s,m10,'assistant',0,'x'); RAISE EXCEPTION 'other owner allowed'; EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL; END;
 BEGIN PERFORM experience.edit_chat_message_and_trim(u,s,m10,'assistant',7,'x'); RAISE EXCEPTION 'conflict allowed'; EXCEPTION WHEN SQLSTATE 'P0425' THEN NULL; END;
 BEGIN PERFORM experience.edit_chat_message_and_trim(u,s,m2,'assistant',0,'x'); RAISE EXCEPTION 'old round allowed'; EXCEPTION WHEN SQLSTATE 'P0424' THEN NULL; END;
 IF EXISTS(SELECT 1 FROM experience.chat_message_overrides WHERE session_id=s) THEN RAISE EXCEPTION 'failed edit still trimmed'; END IF;
 -- 后面有一条玩家改过、一条已经删过，都要能盖成删除
 PERFORM experience.change_chat_message(u,s,m11,'user','edit',0,'changed-11');
 PERFORM experience.change_chat_message(u,s,m12,'assistant','delete',0);
 PERFORM experience.edit_chat_message_and_trim(u,s,m10,'assistant',0,'kept');
 IF (SELECT assistant_reply||user_input FROM experience.session_chat_history WHERE session_id=s AND turn_index=10)<>'keptuser-10' THEN RAISE EXCEPTION 'edited turn wrong'; END IF;
 IF EXISTS(SELECT 1 FROM experience.session_chat_history WHERE session_id=s AND turn_index>10 AND (NOT user_deleted OR NOT assistant_deleted OR user_input<>'' OR assistant_reply IS NOT NULL)) THEN RAISE EXCEPTION 'following turns survived'; END IF;
 IF (SELECT version FROM experience.chat_message_overrides WHERE session_id=s AND message_id=m11 AND role='user')<>2 THEN RAISE EXCEPTION 'edited message version not bumped'; END IF;
 IF (SELECT version FROM experience.chat_message_overrides WHERE session_id=s AND message_id=m12 AND role='assistant')<>1 THEN RAISE EXCEPTION 'deleted message touched again'; END IF;
 IF (SELECT count(*) FROM experience.session_chat_history WHERE session_id=s AND turn_index<10 AND (user_deleted OR assistant_deleted))<>0 THEN RAISE EXCEPTION 'earlier turns touched'; END IF;
 IF EXISTS(SELECT 1 FROM experience.session_chat_history WHERE session_id=b AND (user_deleted OR assistant_deleted)) THEN RAISE EXCEPTION 'branch lost turns'; END IF;
 IF (SELECT count(*) FROM experience.chat_history)<>facts THEN RAISE EXCEPTION 'trim touched generation facts'; END IF;
 -- 网络断了重发同一次修改，结果不变
 PERFORM experience.edit_chat_message_and_trim(u,s,m10,'assistant',0,'kept');
 IF (SELECT version FROM experience.chat_message_overrides WHERE session_id=s AND message_id=m10 AND role='assistant')<>1 THEN RAISE EXCEPTION 'replay double increment'; END IF;
 -- 改玩家的话只删后面的轮次，这一轮的回复还在
 PERFORM experience.edit_chat_message_and_trim(u,s,m8,'user',0,'changed-8');
 IF (SELECT assistant_reply FROM experience.session_chat_history WHERE session_id=s AND turn_index=8)<>'reply-8' THEN RAISE EXCEPTION 'own reply deleted'; END IF;
 -- 删到第 8 轮，就从第 8 轮重写；之后再发一句接着原来的编号
 r := experience.start_chat_history_regeneration(s,NULL,'test/model',120,75,50);
 IF (r->>'turn_index')::int<>8 OR r->>'user_content'<>'changed-8' OR (r->>'revision')::int<>1 THEN RAISE EXCEPTION 'regenerated wrong turn %', r; END IF;
 BEGIN PERFORM experience.edit_chat_message_and_trim(u,s,m8,'user',1,'busy'); RAISE EXCEPTION 'active generation allowed trim'; EXCEPTION WHEN SQLSTATE '55006' THEN NULL; END;
 UPDATE experience.chat_history SET status='success',assistant_reply='again-8' WHERE id=(r->>'history_id')::uuid;
 r := experience.start_chat_history_turn(s,'next','test/model');
 IF (r->>'turn_index')::int<>13 THEN RAISE EXCEPTION 'turn number reused %', r; END IF;
 -- 只删了一边的最后一轮还算数；分支里没删过的对话，走的还是最后一轮
 r := experience.start_chat_history_regeneration(b,NULL,'test/model',120,75,50);
 IF (r->>'turn_index')::int<>12 THEN RAISE EXCEPTION 'inherited last turn wrong %', r; END IF;
 IF has_function_privilege('anon','experience.edit_chat_message_and_trim(uuid,uuid,uuid,text,integer,text)','EXECUTE')
  OR has_function_privilege('authenticated','experience.edit_chat_message_and_trim(uuid,uuid,uuid,text,integer,text)','EXECUTE') THEN RAISE EXCEPTION 'client role can trim'; END IF;
END $$;
SELECT 'PASS: edit and trim following turns, rollback on refusal, replay, branch isolation, regenerate from the kept turn';
