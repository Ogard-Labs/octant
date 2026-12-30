import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { ThreadTaskBoard } from "./ThreadTaskBoard";
import { useThreadTaskList } from "../transcript/threadTaskLists";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ListTodo } from "../ui/icons";

type Props = Pick<ThreadUtilityDockContentProps, "subject">;

/**
 * The thread's newest task list, kept in view beside the thread for a person
 * who opened it from More tools. It is the list the transcript shows, read
 * from the thread's own view, so the two never disagree.
 */
export default function TasksModule(props: Props) {
  const tasks = useThreadTaskList(props.subject.threadId);
  return (
    <section aria-label="Tasks" className="tasks-dock">
      {tasks === undefined ? (
        // The tool's own mark: the neutral state's slashed circle also stood
        // for a clean checkout and an empty Artifacts panel.
        <OctantEmpty
          className="shell-state outline-0"
          icon={<ListTodo aria-hidden="true" size={16} />}
          message="The agent writes one by itself when the work has several steps. You can also ask for it."
          role="status"
          title="No task list yet"
        />
      ) : (
        <ThreadTaskBoard tasks={tasks} />
      )}
    </section>
  );
}
