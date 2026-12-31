import { query, queryOne, transaction, type DatabaseConnection } from "@/src/utility/database/libsql/database.js";
import { cleanText } from "@/helpers/security/security.js";

export interface RelayChain {
  id:string; guild_id:string; owner_id:string; title:string; premise:string;
  contribution_limit:number; review_mode:"owner"|"automatic"|"community";
  join_policy:"open"|"invited"; status:"draft"|"open"|"paused"|"completed"|"cancelled";
  current_turn:number; created_at:string;
}
export interface RelayBranch {
  id:string; chain_id:string; guild_id:string; name:string; parent_contribution_id:string|null;
  created_by:string; is_default:number; current_turn:number;
  status:"open"|"paused"|"completed"|"cancelled";
  archive_publish_status:"none"|"submitting"|"submitted"|"failed";
  archive_entry_id:string|null; created_at:string;
}
export interface RelayContribution {
  id:string; turn_number:number; branch_id:string|null; author_id:string;
  parent_contribution_id:string|null; content:string;
  status:"pending"|"accepted"|"rejected"|"revision_requested"; created_at:string;
  review_note:string|null; is_hidden:number; hidden_by:string|null; hidden_at:string|null; hide_note:string|null;
}
export interface RelayContributionRevision {
  id:string; contribution_id:string; revision_number:number; author_id:string;
  content:string; status:"revision_requested"; created_at:string; review_note:string|null;
}
export interface RelayVoteSummary {
  contribution_id:string; accept_count:number; revision_count:number; vote_count:number;
  current_user_vote:"accept"|"revision"|null;
}
export interface RelayDetails {
  chain:RelayChain; branch?:RelayBranch; branches?:RelayBranch[];
  parentContribution?:RelayContribution|null;
  members:Array<{user_id:string;joined_at:string}>;
  contributions:RelayContribution[]; revisions:RelayContributionRevision[];
  voteSummaries?:RelayVoteSummary[]; next_contributor_id:string;
}
export interface RelayBranchParent {
  id:string; turn_number:number; author_id:string; content:string; branch_name:string;
}

export function parseRelayInvitationResponse(customId:string):{
  action:"accept"|"decline";guildId:string;invitationId:string;
}|null{
  const match=/^relay:invite-(accept|decline):(\d{17,20}):(\d{1,20})$/.exec(customId);
  return match?{action:match[1] as "accept"|"decline",guildId:match[2]!,invitationId:match[3]!}:null;
}

export async function createRelayChain(input:{
  guildId:string;ownerId:string;title:string;premise:string;contributionLimit?:number;
  reviewMode?:"owner"|"automatic"|"community";joinPolicy?:"open"|"invited";
}):Promise<string>{
  const title=cleanText(input.title,180),premise=cleanText(input.premise,1_000);
  const limit=input.contributionLimit??20,mode=input.reviewMode??"owner",joinPolicy=input.joinPolicy??"open";
  if(!title||!premise)throw new Error("Provide a chain title and premise.");
  if(!Number.isInteger(limit)||limit<2||limit>100)throw new Error("Contribution limit must be between 2 and 100.");
  if(!["owner","automatic","community"].includes(mode))throw new Error("Choose owner, automatic or community review.");
  if(!["open","invited"].includes(joinPolicy))throw new Error("Choose open or invitation-only participation.");
  return transaction(async client=>{
    const created=await client.query<{id:string}>(
      `INSERT INTO relay_chains (guild_id,owner_id,title,premise,contribution_limit,review_policy,join_policy,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'open') RETURNING id::text AS id`,
      [input.guildId,input.ownerId,title,premise,limit,mode,joinPolicy],
    );
    const id=created.rows[0]?.id;
    if(!id)throw new Error("The Relay chain could not be created.");
    await client.query("INSERT INTO relay_members (chain_id,guild_id,user_id) VALUES ($1,$2,$3)",[id,input.guildId,input.ownerId]);
    await client.query(
      "INSERT INTO relay_branches (chain_id,guild_id,name,created_by,is_default,current_turn,status) VALUES ($1,$2,'Main',$3,1,1,'open')",
      [id,input.guildId,input.ownerId],
    );
    return id;
  });
}

export async function listRelayChains(guildId:string,limit=15):Promise<Array<{
  id:string;title:string;status:"open"|"paused"|"completed";branches:number;members:number;
}>>{
  return query(
    `SELECT c.id::text AS id,c.title,c.status,
      (SELECT COUNT(*) FROM relay_branches b WHERE b.chain_id=c.id AND b.guild_id=c.guild_id)::INT AS branches,
      (SELECT COUNT(*) FROM relay_members m WHERE m.chain_id=c.id AND m.guild_id=c.guild_id)::INT AS members
     FROM relay_chains c WHERE c.guild_id=$1 AND c.status IN ('open','paused','completed')
     ORDER BY c.created_at DESC LIMIT $2`,
    [guildId,Math.max(1,Math.min(25,Math.floor(limit)))],
  );
}

export async function getRelayChain(guildId:string,chainId:string,branchId?:string,currentUserId=""):Promise<RelayDetails|null>{
  const chain=await queryOne<RelayChain>(
    "SELECT id::text,guild_id::text,owner_id::text,title,premise,contribution_limit,review_policy AS review_mode,join_policy,status,current_turn,created_at FROM relay_chains WHERE id=$1 AND guild_id=$2",
    [chainId,guildId],
  );
  if(!chain)return null;
  const branchRows=await query<RelayBranch>(
    "SELECT id::text,chain_id::text,guild_id::text,name,parent_contribution_id::text,created_by::text,is_default,current_turn,status,archive_publish_status,archive_entry_id::text,created_at FROM relay_branches WHERE chain_id=$1 AND guild_id=$2 ORDER BY is_default DESC,created_at,id LIMIT 25",
    [chainId,guildId],
  );
  const rawBranch=branchId?branchRows.find(item=>item.id===branchId)??null:branchRows.find(item=>item.is_default===1)??branchRows[0]??null;
  if(!rawBranch)return null;
  const resolveDefault=(item:RelayBranch):RelayBranch=>item.is_default!==1?item:{
    ...item,current_turn:chain.current_turn,
    status:chain.current_turn>chain.contribution_limit?"completed":chain.status==="paused"?"paused":chain.status==="cancelled"?"cancelled":"open",
  };
  const branch=resolveDefault(rawBranch);
  const branches=branchRows.map(resolveDefault);
  const [members,contributions,revisions,parentContribution,voteRows]=await Promise.all([
    query<{user_id:string;joined_at:string}>(
      "SELECT user_id::text,joined_at FROM relay_members WHERE chain_id=$1 AND guild_id=$2 ORDER BY rowid ASC LIMIT 100",
      [chainId,guildId],
    ),
    query<RelayContribution>(
      `SELECT id::text,branch_turn_number AS turn_number,branch_id::text,author_id::text,
        parent_contribution_id::text,content,status,created_at,review_note,is_hidden,
        hidden_by::text,hidden_at,hide_note
       FROM relay_contributions WHERE chain_id=$1 AND guild_id=$2 AND branch_id=$3
       ORDER BY branch_turn_number ASC LIMIT 100`,
      [chainId,guildId,branch.id],
    ),
    query<RelayContributionRevision>(
      "SELECT id::text,contribution_id::text,revision_number,author_id::text,content,status,created_at,review_note FROM relay_contribution_revisions WHERE chain_id=$1 AND guild_id=$2 AND contribution_id IN (SELECT id FROM relay_contributions WHERE branch_id=$3 AND chain_id=$1 AND guild_id=$2) ORDER BY contribution_id,revision_number ASC LIMIT 300",
      [chainId,guildId,branch.id],
    ),
    branch.parent_contribution_id
      ? queryOne<RelayContribution>(
        "SELECT id::text,branch_turn_number AS turn_number,branch_id::text,author_id::text,parent_contribution_id::text,content,status,created_at,review_note,is_hidden,hidden_by::text,hidden_at,hide_note FROM relay_contributions WHERE id=$1 AND chain_id=$2 AND guild_id=$3 AND status='accepted' AND is_hidden=0",
        [branch.parent_contribution_id,chainId,guildId],
      )
      : Promise.resolve(null),
    query<RelayVoteSummary>(
      `SELECT vote.contribution_id::text,
        SUM(CASE WHEN vote.vote='accept' THEN 1 ELSE 0 END)::INT AS accept_count,
        SUM(CASE WHEN vote.vote='revision' THEN 1 ELSE 0 END)::INT AS revision_count,
        COUNT(*)::INT AS vote_count,
        MAX(CASE WHEN vote.voter_id=$4 THEN vote.vote ELSE NULL END) AS current_user_vote
       FROM relay_contribution_votes vote
       JOIN relay_contributions contribution ON contribution.id=vote.contribution_id
         AND contribution.chain_id=vote.chain_id AND contribution.guild_id=vote.guild_id
       WHERE vote.chain_id=$1 AND vote.guild_id=$2 AND contribution.branch_id=$3
         AND vote.revision_number=(SELECT COUNT(*) FROM relay_contribution_revisions revision WHERE revision.contribution_id=contribution.id AND revision.guild_id=$2)+1
       GROUP BY vote.contribution_id`,
      [chainId,guildId,branch.id,currentUserId],
    ),
  ]);
  const previous=contributions.filter(item=>item.turn_number<branch.current_turn).at(-1);
  const anchorAuthor=previous?.author_id??parentContribution?.author_id??null;
  const anchorIndex=anchorAuthor?members.findIndex(member=>member.user_id===anchorAuthor):-1;
  const nextContributor=!previous&&!parentContribution
    ? chain.owner_id
    : members[(anchorIndex+1+members.length)%members.length]?.user_id??chain.owner_id;
  return {chain,branch,branches,members,contributions,revisions,parentContribution,voteSummaries:voteRows,next_contributor_id:nextContributor};
}

export async function listRelayBranchParents(guildId:string,chainId:string):Promise<RelayBranchParent[]>{
  return query(
    `SELECT contribution.id::text,contribution.branch_turn_number AS turn_number,
       contribution.author_id::text,contribution.content,branch.name AS branch_name
     FROM relay_contributions contribution
     JOIN relay_branches branch ON branch.id=contribution.branch_id AND branch.chain_id=contribution.chain_id AND branch.guild_id=contribution.guild_id
     WHERE contribution.chain_id=$1 AND contribution.guild_id=$2
       AND contribution.status='accepted' AND contribution.is_hidden=0
     ORDER BY contribution.created_at DESC,contribution.id DESC LIMIT 25`,
    [chainId,guildId],
  );
}

export async function createRelayBranch(input:{
  guildId:string;chainId:string;actorId:string;parentContributionId:string;name:string;
}):Promise<string>{
  const name=cleanText(input.name,80);
  if(!name)throw new Error("Give the branch a name.");
  return transaction(async client=>{
    const chainResult=await client.query<{owner_id:string;status:string}>(
      "SELECT owner_id::text,status FROM relay_chains WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.chainId,input.guildId],
    );
    const chain=chainResult.rows[0];
    if(!chain||!["open","completed"].includes(chain.status))throw new Error("That Relay chain cannot be branched while it is paused or cancelled.");
    const member=await client.query(
      "SELECT 1 FROM relay_members WHERE chain_id=$1 AND guild_id=$2 AND user_id=$3",
      [input.chainId,input.guildId,input.actorId],
    );
    if(!member.rowCount)throw new Error("Join the Relay chain before creating a branch.");
    const parent=await client.query(
      "SELECT id FROM relay_contributions WHERE id=$1 AND chain_id=$2 AND guild_id=$3 AND status='accepted' AND is_hidden=0",
      [input.parentContributionId,input.chainId,input.guildId],
    );
    if(!parent.rowCount)throw new Error("Choose a visible, accepted contribution in this chain as the branch point.");
    const count=await client.query<{count:number|string}>(
      "SELECT COUNT(*) AS count FROM relay_branches WHERE chain_id=$1 AND guild_id=$2",
      [input.chainId,input.guildId],
    );
    if(Number(count.rows[0]?.count??0)>=25)throw new Error("A Relay chain can have at most 25 branches.");
    const duplicate=await client.query(
      "SELECT 1 FROM relay_branches WHERE chain_id=$1 AND guild_id=$2 AND lower(name)=lower($3)",
      [input.chainId,input.guildId,name],
    );
    if(duplicate.rowCount)throw new Error("A branch with that name already exists.");
    const created=await client.query<{id:string}>(
      `INSERT INTO relay_branches (chain_id,guild_id,name,parent_contribution_id,created_by,current_turn,status)
       VALUES ($1,$2,$3,$4,$5,1,'open') RETURNING id::text AS id`,
      [input.chainId,input.guildId,name,input.parentContributionId,input.actorId],
    );
    const id=created.rows[0]?.id;
    if(!id)throw new Error("The Relay branch could not be created.");
    await client.query("UPDATE relay_chains SET status='open',updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2",[input.chainId,input.guildId]);
    return id;
  });
}

export async function setRelayJoinPolicy(input:{
  guildId:string;chainId:string;actorId:string;policy:"open"|"invited";
}):Promise<void>{
  const updated=await queryOne<{id:string}>(
    "UPDATE relay_chains SET join_policy=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND owner_id=$4 AND status IN ('open','paused') RETURNING id::text AS id",
    [input.policy,input.chainId,input.guildId,input.actorId],
  );
  if(!updated)throw new Error("Only the owner of an open or paused chain can change participation rules.");
}

export async function createRelayInvitation(input:{
  guildId:string;chainId:string;inviterId:string;inviteeId:string;
}):Promise<string>{
  if(!/^\d{17,20}$/.test(input.inviteeId))throw new Error("Enter a valid Discord user ID.");
  if(input.inviteeId===input.inviterId)throw new Error("You are already a member as the chain owner.");
  const alreadyMember=await queryOne<{user_id:string}>("SELECT user_id::text FROM relay_members WHERE chain_id=$1 AND guild_id=$2 AND user_id=$3",[input.chainId,input.guildId,input.inviteeId]);
  if(alreadyMember)throw new Error("That user is already a member of this chain.");
  const expiresAt=new Date(Date.now()+7*24*60*60*1000).toISOString();
  const created=await queryOne<{id:string}>(
    `INSERT INTO relay_invitations (chain_id,guild_id,invitee_id,inviter_id,status,expires_at)
     SELECT id,$2,$4,$3,'pending',$5 FROM relay_chains
     WHERE id=$1 AND guild_id=$2 AND owner_id=$3 AND status IN ('open','paused')
     ON CONFLICT (guild_id,chain_id,invitee_id) DO UPDATE SET
       inviter_id=excluded.inviter_id,status='pending',created_at=CURRENT_TIMESTAMP,
       expires_at=excluded.expires_at,responded_at=NULL
     WHERE relay_invitations.status IN ('pending','declined','revoked','expired')
       OR datetime(relay_invitations.expires_at)<=datetime('now')
     RETURNING id::text AS id`,
    [input.chainId,input.guildId,input.inviterId,input.inviteeId,expiresAt],
  );
  if(!created)throw new Error("The chain owner can invite members; that user may already have an active invitation or member access.");
  return created.id;
}

export async function respondRelayInvitation(input:{
  guildId:string;invitationId:string;userId:string;accept:boolean;
}):Promise<string>{
  const result=await transaction(async client=>{
    const selected=await client.query<{id:string;chain_id:string;invitee_id:string;status:string;expires_at:string}>(
      "SELECT id::text,chain_id::text,invitee_id::text,status,expires_at FROM relay_invitations WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.invitationId,input.guildId],
    );
    const invitation=selected.rows[0];
    if(!invitation||invitation.invitee_id!==input.userId)throw new Error("That invitation does not belong to you.");
    if(invitation.status!=="pending")throw new Error("That Relay invitation is no longer pending.");
    if(Date.parse(invitation.expires_at)<=Date.now()){
      await client.query("UPDATE relay_invitations SET status='expired',responded_at=CURRENT_TIMESTAMP WHERE id=$1 AND guild_id=$2",[input.invitationId,input.guildId]);
      return {chainId:invitation.chain_id,expired:true};
    }
    const chain=await client.query<{status:string}>(
      "SELECT status FROM relay_chains WHERE id=$1 AND guild_id=$2",
      [invitation.chain_id,input.guildId],
    );
    if(!chain.rowCount||!["open","paused"].includes(chain.rows[0]!.status))throw new Error("That Relay chain is no longer accepting invited members.");
    if(input.accept){
      await client.query(
        "INSERT INTO relay_members (chain_id,guild_id,user_id) VALUES ($1,$2,$3) ON CONFLICT (chain_id,user_id) DO NOTHING",
        [invitation.chain_id,input.guildId,input.userId],
      );
    }
    await client.query(
      "UPDATE relay_invitations SET status=$1,responded_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3 AND status='pending'",
      [input.accept?"accepted":"declined",input.invitationId,input.guildId],
    );
    return {chainId:invitation.chain_id,expired:false};
  });
  if(result.expired)throw new Error("That Relay invitation has expired.");
  return result.chainId;
}
export async function joinRelayChain(guildId:string,chainId:string,userId:string):Promise<boolean>{
  const row=await queryOne<{id:string}>(
    `INSERT INTO relay_members (chain_id,guild_id,user_id)
     SELECT chain.id,$2,$3 FROM relay_chains chain
     WHERE chain.id=$1 AND chain.guild_id=$2 AND chain.status='open' AND chain.join_policy='open'
     ON CONFLICT (chain_id,user_id) DO NOTHING RETURNING user_id::text AS id`,
    [chainId,guildId,userId],
  );
  return Boolean(row);
}

async function advanceRelayBranch(
  client:DatabaseConnection,guildId:string,chainId:string,
  branch:Pick<RelayBranch,"id"|"is_default">,nextTurn:number,limit:number,
):Promise<void>{
  const status=nextTurn>limit?"completed":"open";
  await client.query(
    "UPDATE relay_branches SET current_turn=$1,status=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$3 AND chain_id=$4 AND guild_id=$5",
    [nextTurn,status,branch.id,chainId,guildId],
  );
  if(branch.is_default===1){
    await client.query("UPDATE relay_chains SET current_turn=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3",[nextTurn,chainId,guildId]);
  }
  if(status==="completed"){
    await client.query(
      `UPDATE relay_chains SET status=CASE
        WHEN EXISTS (SELECT 1 FROM relay_branches branch WHERE branch.chain_id=$1 AND branch.guild_id=$2 AND branch.status='open'
          AND (branch.is_default=0 OR branch.current_turn<=(SELECT contribution_limit FROM relay_chains WHERE id=$1 AND guild_id=$2))) THEN 'open'
        WHEN EXISTS (SELECT 1 FROM relay_branches branch WHERE branch.chain_id=$1 AND branch.guild_id=$2 AND branch.status='paused'
          AND (branch.is_default=0 OR branch.current_turn<=(SELECT contribution_limit FROM relay_chains WHERE id=$1 AND guild_id=$2))) THEN 'paused'
        ELSE 'completed' END,updated_at=CURRENT_TIMESTAMP
       WHERE id=$1 AND guild_id=$2 AND status<>'cancelled'`,
      [chainId,guildId],
    );
  }
}

export async function submitRelayContribution(input:{
  guildId:string;chainId:string;authorId:string;content:string;branchId?:string;
}):Promise<{id:string;status:"pending"|"accepted";turn:number}>{
  const content=cleanText(input.content,1_500);
  if(!content)throw new Error("Write a contribution before submitting.");
  return transaction(async client=>{
    const result=await client.query<{
      owner_id:string;contribution_limit:number;review_mode:"owner"|"automatic"|"community";status:string;
    }>(
      "SELECT owner_id::text,contribution_limit,review_policy AS review_mode,status FROM relay_chains WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.chainId,input.guildId],
    );
    const chain=result.rows[0];
    if(!chain||chain.status!=="open")throw new Error("That Relay chain is not open.");
    const branchResult=await client.query<RelayBranch>(
      `SELECT id::text,chain_id::text,guild_id::text,name,parent_contribution_id::text,created_by::text,
        is_default,current_turn,status,archive_publish_status,archive_entry_id::text,created_at
       FROM relay_branches WHERE chain_id=$1 AND guild_id=$2 AND id=COALESCE($3,
         (SELECT id FROM relay_branches WHERE chain_id=$1 AND guild_id=$2 AND is_default=1)) FOR UPDATE`,
      [input.chainId,input.guildId,input.branchId??null],
    );
    const branch=branchResult.rows[0];
    if(!branch||branch.status!=="open")throw new Error("That Relay branch is not open.");
    const member=await client.query(
      "SELECT user_id FROM relay_members WHERE chain_id=$1 AND guild_id=$2 AND user_id=$3",
      [input.chainId,input.guildId,input.authorId],
    );
    if(!member.rowCount)throw new Error("Join the chain or accept its invitation before contributing.");
    if(branch.current_turn>chain.contribution_limit)throw new Error("This branch has reached its contribution limit.");
    const prior=await client.query<{id:string;status:string;author_id:string;is_hidden:number}>(
      "SELECT id::text,status,author_id::text,is_hidden FROM relay_contributions WHERE chain_id=$1 AND guild_id=$2 AND branch_id=$3 AND branch_turn_number=$4",
      [input.chainId,input.guildId,branch.id,branch.current_turn],
    );
    const existing=prior.rows[0];
    if(existing?.is_hidden===1)throw new Error("This turn was hidden by a moderator and cannot be revised.");
    if(existing&&existing.status!=="revision_requested")throw new Error("This turn already has a contribution awaiting review or acceptance.");
    const members=await client.query<{user_id:string}>(
      "SELECT user_id::text FROM relay_members WHERE chain_id=$1 AND guild_id=$2 ORDER BY rowid ASC",
      [input.chainId,input.guildId],
    );
    const memberIds=members.rows.map(row=>row.user_id);
    const previous=await client.query<{id:string;author_id:string}>(
      "SELECT id::text,author_id::text FROM relay_contributions WHERE chain_id=$1 AND guild_id=$2 AND branch_id=$3 AND branch_turn_number<$4 ORDER BY branch_turn_number DESC LIMIT 1",
      [input.chainId,input.guildId,branch.id,branch.current_turn],
    );
    const previousAuthor=previous.rows[0]?.author_id;
    const parent=previous.rows[0]?.id??branch.parent_contribution_id;
    const parentAuthor=previousAuthor??(branch.parent_contribution_id
      ?(await client.query<{author_id:string}>("SELECT author_id::text FROM relay_contributions WHERE id=$1 AND chain_id=$2 AND guild_id=$3",[branch.parent_contribution_id,input.chainId,input.guildId])).rows[0]?.author_id
      :null);
    const anchorAuthor=previousAuthor??parentAuthor;
    const anchorIndex=anchorAuthor?memberIds.indexOf(anchorAuthor):-1;
    const expectedAuthor=existing?.status==="revision_requested"
      ?existing.author_id
      :!previousAuthor&&!parentAuthor?chain.owner_id
      :memberIds[(anchorIndex+1+memberIds.length)%memberIds.length]??chain.owner_id;
    if(existing&&existing.author_id!==input.authorId)throw new Error("Only the original contributor can revise this turn.");
    if(expectedAuthor!==input.authorId)throw new Error("It is not your turn. The next contributor is <@"+expectedAuthor+">.");
    const auto=chain.review_mode==="automatic";
    let id="";
    if(existing){
      const revisionCount=await client.query<{count:number|string}>(
        "SELECT COUNT(*) AS count FROM relay_contribution_revisions WHERE contribution_id=$1 AND guild_id=$2",
        [existing.id,input.guildId],
      );
      const revisionNumber=Number(revisionCount.rows[0]?.count??0)+1;
      await client.query(
        `INSERT INTO relay_contribution_revisions (contribution_id,chain_id,guild_id,revision_number,author_id,content,status,review_note)
         SELECT id,chain_id,guild_id,$1,author_id,content,status,review_note FROM relay_contributions
         WHERE id=$2 AND chain_id=$3 AND guild_id=$4`,
        [revisionNumber,existing.id,input.chainId,input.guildId],
      );
      await client.query(
        "UPDATE relay_contributions SET content=$1,status=$2,created_at=CURRENT_TIMESTAMP,reviewed_by=NULL,review_note=NULL WHERE id=$3 AND chain_id=$4 AND guild_id=$5",
        [content,auto?"accepted":"pending",existing.id,input.chainId,input.guildId],
      );
      id=existing.id;
    }else{
      const nextGlobal=await client.query<{next_turn:number|string}>(
        "SELECT COALESCE(MAX(turn_number),0)+1 AS next_turn FROM relay_contributions WHERE chain_id=$1 AND guild_id=$2",
        [input.chainId,input.guildId],
      );
      const inserted=await client.query<{id:string}>(
        `INSERT INTO relay_contributions (chain_id,guild_id,turn_number,branch_id,branch_turn_number,author_id,parent_contribution_id,content,status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id::text AS id`,
        [input.chainId,input.guildId,Number(nextGlobal.rows[0]?.next_turn??1),branch.id,branch.current_turn,input.authorId,parent,content,auto?"accepted":"pending"],
      );
      id=inserted.rows[0]?.id??"";
    }
    if(!id)throw new Error("The contribution could not be saved.");
    if(auto)await advanceRelayBranch(client,input.guildId,input.chainId,branch,branch.current_turn+1,chain.contribution_limit);
    return {id,status:auto?"accepted":"pending",turn:branch.current_turn};
  });
}

export async function reviewRelayContribution(input:{
  guildId:string;chainId:string;contributionId:string;reviewerId:string;
  approve:boolean;requestRevision?:boolean;note?:string;
}):Promise<void>{
  await transaction(async client=>{
    const result=await client.query<{
      id:string;branch_id:string;status:string;is_hidden:number;owner_id:string;current_turn:number;
      contribution_limit:number;review_mode:string;is_default:number;
    }>(
      `SELECT contribution.id::text,contribution.branch_id::text,contribution.status,contribution.is_hidden,chain.owner_id::text,
        branch.current_turn,chain.contribution_limit,chain.review_policy AS review_mode,branch.is_default
       FROM relay_contributions contribution
       JOIN relay_chains chain ON chain.id=contribution.chain_id AND chain.guild_id=contribution.guild_id
       JOIN relay_branches branch ON branch.id=contribution.branch_id AND branch.chain_id=contribution.chain_id AND branch.guild_id=contribution.guild_id
       WHERE contribution.id=$1 AND contribution.chain_id=$2 AND contribution.guild_id=$3 FOR UPDATE`,
      [input.contributionId,input.chainId,input.guildId],
    );
    const row=result.rows[0];
    if(!row||row.status!=="pending"||row.is_hidden!==0)throw new Error("That pending contribution was not found.");
    if(row.owner_id!==input.reviewerId)throw new Error("Only the chain owner can review contributions.");
    if(row.review_mode!=="owner")throw new Error("This chain uses community review or automatic acceptance.");
    const status=input.approve?"accepted":input.requestRevision?"revision_requested":"rejected";
    await client.query(
      "UPDATE relay_contributions SET status=$1,reviewed_by=$2,review_note=$3 WHERE id=$4 AND chain_id=$5 AND guild_id=$6",
      [status,input.reviewerId,cleanText(input.note,500)||null,input.contributionId,input.chainId,input.guildId],
    );
    if(input.approve||!input.requestRevision){
      await advanceRelayBranch(client,input.guildId,input.chainId,{id:row.branch_id,is_default:row.is_default},row.current_turn+1,row.contribution_limit);
    }
  });
}

export async function voteRelayContribution(input:{
  guildId:string;chainId:string;contributionId:string;voterId:string;vote:"accept"|"revision";
}):Promise<"pending"|"accepted"|"revision_requested">{
  return transaction(async client=>{
    const selected=await client.query<{
      id:string;branch_id:string;author_id:string;status:string;is_hidden:number;review_mode:string;
      contribution_limit:number;is_default:number;current_turn:number;
    }>(
      `SELECT contribution.id::text,contribution.branch_id::text,contribution.author_id::text,
        contribution.status,contribution.is_hidden,chain.review_policy AS review_mode,chain.contribution_limit,branch.is_default,branch.current_turn
       FROM relay_contributions contribution
       JOIN relay_chains chain ON chain.id=contribution.chain_id AND chain.guild_id=contribution.guild_id
       JOIN relay_branches branch ON branch.id=contribution.branch_id AND branch.chain_id=contribution.chain_id AND branch.guild_id=contribution.guild_id
       WHERE contribution.id=$1 AND contribution.chain_id=$2 AND contribution.guild_id=$3 FOR UPDATE`,
      [input.contributionId,input.chainId,input.guildId],
    );
    const row=selected.rows[0];
    if(!row||row.status!=="pending"||row.is_hidden!==0)throw new Error("That contribution is no longer awaiting review.");
    if(row.review_mode!=="community")throw new Error("This chain does not use community review.");
    if(row.author_id===input.voterId)throw new Error("You cannot vote on your own contribution.");
    const member=await client.query("SELECT 1 FROM relay_members WHERE chain_id=$1 AND guild_id=$2 AND user_id=$3",[input.chainId,input.guildId,input.voterId]);
    if(!member.rowCount)throw new Error("Only chain members can vote.");
    const revisionCount=await client.query<{count:number|string}>(
      "SELECT COUNT(*) AS count FROM relay_contribution_revisions WHERE contribution_id=$1 AND guild_id=$2",
      [input.contributionId,input.guildId],
    );
    const revisionNumber=Number(revisionCount.rows[0]?.count??0)+1;
    await client.query(
      `INSERT INTO relay_contribution_votes (chain_id,guild_id,contribution_id,revision_number,voter_id,vote)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (contribution_id,revision_number,voter_id) DO UPDATE SET vote=excluded.vote,created_at=CURRENT_TIMESTAMP`,
      [input.chainId,input.guildId,input.contributionId,revisionNumber,input.voterId,input.vote],
    );
    const totals=await client.query<{accept_count:number|string;revision_count:number|string;vote_count:number|string}>(
      `SELECT SUM(CASE WHEN vote='accept' THEN 1 ELSE 0 END) AS accept_count,
        SUM(CASE WHEN vote='revision' THEN 1 ELSE 0 END) AS revision_count,COUNT(*) AS vote_count
       FROM relay_contribution_votes WHERE contribution_id=$1 AND chain_id=$2 AND guild_id=$3 AND revision_number=$4`,
      [input.contributionId,input.chainId,input.guildId,revisionNumber],
    );
    const voters=await client.query<{count:number|string}>(
      "SELECT COUNT(*) AS count FROM relay_members WHERE chain_id=$1 AND guild_id=$2 AND user_id<>$3",
      [input.chainId,input.guildId,row.author_id],
    );
    const eligible=Number(voters.rows[0]?.count??0),required=Math.min(3,eligible);
    const accepted=Number(totals.rows[0]?.accept_count??0),revisions=Number(totals.rows[0]?.revision_count??0);
    const votes=Number(totals.rows[0]?.vote_count??0);
    if(required===0)throw new Error("No other chain members are available to review this contribution.");
    if(votes<required)return "pending";
    const status=accepted>revisions?"accepted":"revision_requested";
    await client.query(
      "UPDATE relay_contributions SET status=$1,reviewed_by=NULL,review_note=$2 WHERE id=$3 AND chain_id=$4 AND guild_id=$5 AND status='pending'",
      [status,status==="accepted"?"Community approved this contribution.":"Community review requested a revision.",input.contributionId,input.chainId,input.guildId],
    );
    if(status==="accepted"){
      await advanceRelayBranch(client,input.guildId,input.chainId,{id:row.branch_id,is_default:row.is_default},row.current_turn+1,row.contribution_limit);
    }
    return status;
  });
}

export async function hideRelayContribution(input:{
  guildId:string;chainId:string;contributionId:string;moderatorId:string;note:string;
}):Promise<void>{
  const note=cleanText(input.note,500);
  if(!note)throw new Error("Provide a moderation reason before hiding the contribution.");
  await transaction(async client=>{
    const selected=await client.query<{
      id:string;status:string;branch_id:string;branch_turn_number:number;
      current_turn:number;contribution_limit:number;is_default:number;
    }>(
      `SELECT contribution.id::text,contribution.status,contribution.branch_id::text,
        contribution.branch_turn_number,branch.current_turn,chain.contribution_limit,branch.is_default
       FROM relay_contributions contribution
       JOIN relay_branches branch ON branch.id=contribution.branch_id AND branch.chain_id=contribution.chain_id AND branch.guild_id=contribution.guild_id
       JOIN relay_chains chain ON chain.id=contribution.chain_id AND chain.guild_id=contribution.guild_id
       WHERE contribution.id=$1 AND contribution.chain_id=$2 AND contribution.guild_id=$3
         AND contribution.is_hidden=0 AND contribution.status IN ('accepted','pending','revision_requested') FOR UPDATE`,
      [input.contributionId,input.chainId,input.guildId],
    );
    const row=selected.rows[0];
    if(!row)throw new Error("That contribution is unavailable or already hidden.");
    await client.query(
      `UPDATE relay_contributions SET is_hidden=1,hidden_by=$1,hidden_at=CURRENT_TIMESTAMP,hide_note=$2,
        status=CASE WHEN status IN ('pending','revision_requested') THEN 'rejected' ELSE status END
       WHERE id=$3 AND chain_id=$4 AND guild_id=$5 AND is_hidden=0`,
      [input.moderatorId,note,input.contributionId,input.chainId,input.guildId],
    );
    if(["pending","revision_requested"].includes(row.status)){
      await advanceRelayBranch(
        client,input.guildId,input.chainId,{id:row.branch_id,is_default:row.is_default},
        row.current_turn+1,row.contribution_limit,
      );
    }
  });
}
export async function setRelayChainStatus(input:{
  guildId:string;chainId:string;actorId:string;status:"paused"|"open"|"cancelled";
}):Promise<void>{
  await transaction(async client=>{
    const row=await client.query<{owner_id:string;status:string}>(
      "SELECT owner_id::text,status FROM relay_chains WHERE id=$1 AND guild_id=$2 FOR UPDATE",
      [input.chainId,input.guildId],
    );
    const chain=row.rows[0];
    if(!chain||chain.owner_id!==input.actorId)throw new Error("Only the chain owner can change its status.");
    if(input.status==="open"&&!["paused","open"].includes(chain.status))throw new Error("A completed or cancelled chain cannot be reopened.");
    if(input.status==="paused"&&chain.status!=="open")throw new Error("Only an open chain can be paused.");
    if(input.status==="cancelled"&&!["open","paused","draft"].includes(chain.status))throw new Error("That chain cannot be cancelled.");
    await client.query("UPDATE relay_chains SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE id=$2 AND guild_id=$3",[input.status,input.chainId,input.guildId]);
    await client.query(
      "UPDATE relay_branches SET status=$1,updated_at=CURRENT_TIMESTAMP WHERE chain_id=$2 AND guild_id=$3 AND status IN ('open','paused')",
      [input.status==="open"?"open":input.status,input.chainId,input.guildId],
    );
  });
}

export async function reserveRelayArchivePublication(input:{
  guildId:string;chainId:string;branchId:string;ownerId:string;
}):Promise<boolean>{
  const reserved=await queryOne<{id:string}>(
    `UPDATE relay_branches SET status='completed',archive_publish_status='submitting',updated_at=CURRENT_TIMESTAMP
     WHERE id=$1 AND chain_id=$2 AND guild_id=$3
       AND (status='completed' OR (is_default=1 AND current_turn>(SELECT contribution_limit FROM relay_chains WHERE id=$2 AND guild_id=$3)))
       AND EXISTS (SELECT 1 FROM relay_chains WHERE id=$2 AND guild_id=$3 AND owner_id=$4)
       AND (archive_publish_status IN ('none','failed')
         OR (archive_publish_status='submitting' AND datetime(updated_at)<=datetime('now','-10 minutes')))
     RETURNING id::text AS id`,
    [input.branchId,input.chainId,input.guildId,input.ownerId],
  );
  return Boolean(reserved);
}

export async function finishRelayArchivePublication(input:{
  guildId:string;chainId:string;branchId:string;ownerId:string;archiveEntryId:string;
}):Promise<void>{
  const saved=await queryOne<{id:string}>(
    `UPDATE relay_branches SET archive_publish_status='submitted',archive_entry_id=$1,updated_at=CURRENT_TIMESTAMP
     WHERE id=$2 AND chain_id=$3 AND guild_id=$4 AND archive_publish_status='submitting'
       AND EXISTS (SELECT 1 FROM relay_chains WHERE id=$3 AND guild_id=$4 AND owner_id=$5)
     RETURNING id::text AS id`,
    [input.archiveEntryId,input.branchId,input.chainId,input.guildId,input.ownerId],
  );
  if(!saved)throw new Error("The Relay Archive publication state changed before it could be saved.");
}

export async function failRelayArchivePublication(input:{
  guildId:string;chainId:string;branchId:string;ownerId:string;
}):Promise<void>{
  await query(
    "UPDATE relay_branches SET archive_publish_status='failed',updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND chain_id=$2 AND guild_id=$3 AND archive_publish_status='submitting' AND EXISTS (SELECT 1 FROM relay_chains WHERE id=$2 AND guild_id=$3 AND owner_id=$4)",
    [input.branchId,input.chainId,input.guildId,input.ownerId],
  );
}

export function formatRelayCompilation(details:RelayDetails):string{
  const status=details.branch?.status??details.chain.status;
  if(status!=="completed")throw new Error("Only completed Relay branches can be compiled.");
  const accepted=[...details.contributions]
    .filter(contribution=>contribution.status==="accepted"&&contribution.is_hidden===0)
    .sort((left,right)=>left.turn_number-right.turn_number);
  const premise=details.chain.premise.replace(/\r\n?/g,"\n");
  const branchTitle=details.branch&&details.branch.is_default!==1?"\nBranch: "+details.branch.name:"";
  const forkContext=details.parentContribution
    ?["","Forked after turn "+details.parentContribution.turn_number+" by <@"+details.parentContribution.author_id+">:",details.parentContribution.content,""]
    :[];
  return [
    "# "+details.chain.title+branchTitle,"",
    ...premise.split("\n").map(line=>"> "+line),
    ...forkContext,
    "- Status: Completed",
    "- Branch: "+(details.branch?.name??"Main"),
    "- Accepted contributions: "+accepted.length,
    "",
    ...(accepted.length?accepted.flatMap(contribution=>[
      "## Turn "+contribution.turn_number,
      "Contributor: <@"+contribution.author_id+">","",contribution.content,"",
    ]):["No contributions were accepted.",""]),
  ].join("\n").trimEnd()+"\n";
}
