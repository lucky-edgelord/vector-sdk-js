//! Live check of headless video: a test file with sound, then an Xvfb virtual screen, into a voice
//! Channel found by name. Test-only harness, dropped into vector_sdk's examples by the workflow.
use std::time::Duration;

use vector_sdk::voice::{VideoKind, VideoSource};
use vector_sdk::VectorBot;

#[tokio::main]
async fn main() -> vector_sdk::Result<()> {
    let wanted = std::env::var("VIDEO_CHANNEL").unwrap_or_else(|_| "radio".into()).to_lowercase();
    let secs: u64 = std::env::var("VIDEO_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(240);
    let bot = VectorBot::builder().public().nsec(std::env::var("VECTOR_NSEC").expect("VECTOR_NSEC")).build().await?;
    println!("bot {}", bot.npub());
    let listener = bot.clone();
    tokio::spawn(async move { listener.run(|_, _| async {}).await });
    if let Ok(invite) = std::env::var("VECTOR_INVITE") {
        if !invite.is_empty() {
            match bot.join(&invite).await {
                Ok(_) => println!("joined the community from the invite"),
                Err(e) => println!("invite: {e} (fine if already a member)"),
            }
        }
    }
    let mut channel = None;
    for _ in 0..120 {
        for c in bot.communities().await {
            for ch in c.channels().await {
                if ch.name().to_lowercase().contains(&wanted) {
                    println!("found channel {:?} {}", ch.name(), ch.id());
                    channel = Some(ch.id().to_string());
                }
            }
        }
        if channel.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    let channel = channel.unwrap_or_else(|| panic!("no channel matching {wanted:?}"));
    let call = bot.channel(&channel).join_voice().await?;
    println!("in the call; members: {}", bot.channel(&channel).voice_members().len());

    for (label, source, secs, kind) in [
        ("sea shanty video with sound, as a camera", VideoSource::file("video-live-test/shanty.mp4", false), 175, VideoKind::Camera),
        ("test pattern with a tone, as a screen", VideoSource::file("test.mp4", true), secs / 2, VideoKind::Screen),
        ("Xvfb virtual screen :99, as a screen", VideoSource::x11(":99"), secs, VideoKind::Screen),
    ] {
        println!("== sharing {label} for up to {secs}s");
        let share = match call.share_video(source, kind).await {
            Ok(s) => s,
            Err(e) => {
                println!("FAILED to share {label}: {e}");
                continue;
            }
        };
        for i in 0..secs / 10 {
            tokio::time::sleep(Duration::from_secs(10)).await;
            println!("  {}s: {} frames sent, ended={}", (i + 1) * 10, share.frames_sent(), share.ended());
            if share.ended() {
                break;
            }
        }
        share.stop();
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
    call.leave().await;
    println!("done");
    Ok(())
}
